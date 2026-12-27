-- Inventory is authoritative on the primary. Public availability is a snapshot.
CREATE INDEX holds_by_buyer_show ON holds(buyer_id,performance_id,expires_at)
  WHERE status IN ('active','converted');

-- Lock one buyer before checking aggregate limits. Independent buyers do not
-- block each other here. The actor comes exclusively from the session.
CREATE FUNCTION lock_buyer() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE buyer uuid := actor_id();
BEGIN
  PERFORM 1 FROM users u JOIN user_roles r ON r.user_id=u.id
    WHERE u.id=buyer AND u.status='active' AND r.role='buyer'
    FOR NO KEY UPDATE OF u FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403'; END IF;
  RETURN buyer;
END $$;

-- Success-only replay. Domain errors roll back the claim along with any writes.
CREATE FUNCTION claim_booking(op text, key_text text, fingerprint bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE prior request_keys;
BEGIN
  INSERT INTO request_keys(buyer_id,operation,request_key,payload_digest,expires_at)
    VALUES(actor_id(),op,key_text,fingerprint,now()+interval '24 hours')
    ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT prior FROM request_keys WHERE buyer_id=actor_id()
    AND operation=op AND request_key=key_text FOR UPDATE;
  IF prior.payload_digest IS DISTINCT FROM fingerprint THEN
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='TM409';
  END IF;
  RETURN prior.response_body;
END $$;

CREATE FUNCTION save_booking(op text, key_text text, result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  UPDATE request_keys SET response_code=201,response_body=result
    WHERE buyer_id=actor_id() AND operation=op AND request_key=key_text;
  RETURN result;
END $$;

-- Read one immutable quote even if its event has subsequently been withdrawn.
-- Derive expiry at read time so a stopped worker cannot prolong a reservation.
CREATE FUNCTION booking_details(resource uuid, as_order boolean) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  WITH stamp AS MATERIALIZED (SELECT clock_timestamp() AS moment)
  SELECT jsonb_build_object(
    'id',CASE WHEN as_order THEN o.id ELSE h.id END,
    'holdId',h.id,'orderId',o.id,
    'status',CASE WHEN h.status='active' AND h.expires_at<=moment THEN 'expired'
                  WHEN as_order THEN o.status ELSE h.status END,
    'orderStatus',CASE WHEN o.status='pending_payment' AND h.expires_at<=moment THEN 'expired' ELSE o.status END,
    'performanceId',p.id,'eventId',p.event_id,'title',e.title,'startsAt',p.starts_at,
    'serverTime',moment,'expiresAt',h.expires_at,'priceVersion',h.price_version,
    'currency',h.currency,'totalMinor',q.total,'items',q.items)
  FROM holds h CROSS JOIN stamp
  LEFT JOIN orders o ON o.hold_id=h.id
  JOIN performances p ON p.id=h.performance_id JOIN events e ON e.id=p.event_id
  CROSS JOIN LATERAL (
    SELECT sum(i.line_total_minor) AS total,
      jsonb_agg(jsonb_build_object('seatId',i.seat_id,'section',s.section,'row',s.row_label,
        'label',s.seat_label,'priceMinor',i.price_minor,'feeMinor',i.fee_minor,
        'taxMinor',i.tax_minor,'discountMinor',i.discount_minor,'totalMinor',i.line_total_minor)
        ORDER BY s.section,s.row_label,s.seat_label) AS items
    FROM hold_items i JOIN seats s ON s.id=i.seat_id WHERE i.hold_id=h.id
  ) q
  WHERE h.buyer_id=actor_id() AND
    ((as_order AND o.id=resource) OR (NOT as_order AND h.id=resource))
$$;

CREATE FUNCTION check_sale(pid uuid) RETURNS performances
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE show performances;
BEGIN
  SELECT p.* INTO show FROM performances p JOIN events e ON e.id=p.event_id
    JOIN hosts org ON org.id=e.host_id
    WHERE p.id=pid AND p.status IN ('on_sale','paused') AND e.status='published' AND org.status='verified'
    FOR SHARE OF p,e,org;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  IF show.status<>'on_sale' THEN RAISE EXCEPTION 'SALES_CLOSED' USING ERRCODE='TM409'; END IF;
  RETURN show;
END $$;

CREATE FUNCTION reserve_seats(pid uuid, requested uuid[], expected integer, key_text text, fingerprint bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE
  buyer uuid := lock_buyer(); replay jsonb; show performances; moment timestamptz;
  amount int := cardinality(requested); changed int; hid uuid; deadline timestamptz;
BEGIN
  IF amount IS NULL OR amount NOT BETWEEN 1 AND 8 OR
     amount<>(SELECT count(DISTINCT id) FROM unnest(requested) id) THEN
    RAISE EXCEPTION 'INVALID_SEATS' USING ERRCODE='TM400';
  END IF;
  replay := claim_booking('reserve',key_text,fingerprint);
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  show := check_sale(pid);
  IF show.price_version IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'PRICE_CHANGED' USING ERRCODE='TM409';
  END IF;

  -- Lock in the same order as checkout and cleanup. Reload prior owners in
  -- a NEW statement after waiting, before taking the decision timestamp.
  PERFORM s.seat_id FROM performance_seats s WHERE s.performance_id=pid AND s.seat_id=ANY(requested)
    ORDER BY s.seat_id FOR UPDATE;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>amount THEN RAISE EXCEPTION 'INVALID_SEATS' USING ERRCODE='TM400'; END IF;
  PERFORM h.id FROM holds h WHERE h.id IN (
    SELECT s.hold_id FROM performance_seats s WHERE s.performance_id=pid AND s.seat_id=ANY(requested)
  ) ORDER BY h.id FOR SHARE;
  PERFORM t.id FROM price_tiers t JOIN performance_seats s ON s.performance_id=t.performance_id AND s.tier_id=t.id
    WHERE s.performance_id=pid AND s.seat_id=ANY(requested) ORDER BY t.id FOR SHARE OF t;
  moment := clock_timestamp();
  deadline := least(moment+interval '5 minutes',show.sales_close_at,show.starts_at);
  IF moment<show.sales_open_at OR moment>=deadline THEN
    RAISE EXCEPTION 'SALES_CLOSED' USING ERRCODE='TM409';
  END IF;
  IF EXISTS (SELECT FROM performance_seats s LEFT JOIN holds h ON h.id=s.hold_id
    WHERE s.performance_id=pid AND s.seat_id=ANY(requested)
    AND (s.order_id IS NOT NULL OR (h.status='active' AND h.expires_at>moment))) THEN
    RAISE EXCEPTION 'SEAT_UNAVAILABLE' USING ERRCODE='TM409';
  END IF;
  IF amount+(SELECT count(*) FROM holds h JOIN hold_items i ON i.hold_id=h.id
    WHERE h.buyer_id=buyer AND h.performance_id=pid AND
      (h.status='converted' OR (h.status='active' AND h.expires_at>moment)))>8 THEN
    RAISE EXCEPTION 'SEAT_LIMIT' USING ERRCODE='TM409';
  END IF;

  INSERT INTO holds(buyer_id,performance_id,currency,price_version,created_at,expires_at)
    VALUES(buyer,pid,show.currency,expected,moment,deadline) RETURNING id INTO hid;
  INSERT INTO hold_items(hold_id,performance_id,seat_id,price_minor)
    SELECT hid,pid,s.seat_id,t.price_minor FROM performance_seats s
    JOIN price_tiers t ON t.performance_id=pid AND t.id=s.tier_id
    WHERE s.performance_id=pid AND s.seat_id=ANY(requested);
  UPDATE performance_seats SET hold_id=hid
    WHERE performance_id=pid AND seat_id=ANY(requested) AND order_id IS NULL;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>amount THEN RAISE EXCEPTION 'SEAT_UNAVAILABLE' USING ERRCODE='TM409'; END IF;
  INSERT INTO outbox(destination,effect_key,kind,payload)
    VALUES('availability','held:'||hid,'seats.held',jsonb_build_object('performanceId',pid,'seatIds',requested));
  RETURN save_booking('reserve',key_text,booking_details(hid,false));
END $$;

CREATE FUNCTION start_checkout(hid uuid, key_text text, fingerprint bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE buyer uuid := lock_buyer(); replay jsonb; held holds; show performances; oid uuid; moment timestamptz;
BEGIN
  replay := claim_booking('checkout',key_text,fingerprint);
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  SELECT * INTO held FROM holds WHERE id=hid AND buyer_id=buyer;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  show := check_sale(held.performance_id);
  PERFORM s.seat_id FROM performance_seats s JOIN hold_items i USING(performance_id,seat_id)
    WHERE i.hold_id=hid ORDER BY s.seat_id FOR UPDATE OF s;
  SELECT * INTO STRICT held FROM holds WHERE id=hid FOR UPDATE;
  moment := clock_timestamp();
  IF held.status='expired' OR (held.status='active' AND held.expires_at<=moment) THEN
    RAISE EXCEPTION 'HOLD_EXPIRED' USING ERRCODE='TM409';
  END IF;
  IF held.status<>'active' OR EXISTS (
    SELECT FROM hold_items i JOIN performance_seats s USING(performance_id,seat_id)
    WHERE i.hold_id=hid AND s.hold_id IS DISTINCT FROM hid
  ) THEN RAISE EXCEPTION 'HOLD_INACTIVE' USING ERRCODE='TM409'; END IF;
  IF moment<show.sales_open_at OR moment>=least(show.sales_close_at,show.starts_at) THEN
    RAISE EXCEPTION 'SALES_CLOSED' USING ERRCODE='TM409';
  END IF;
  SELECT id INTO oid FROM orders WHERE hold_id=hid;
  IF NOT FOUND THEN
    INSERT INTO orders(hold_id,buyer_id,performance_id,currency,total_minor)
      SELECT hid,buyer,held.performance_id,held.currency,sum(line_total_minor)
      FROM hold_items WHERE hold_id=hid RETURNING id INTO oid;
    INSERT INTO order_items(order_id,hold_id,performance_id,seat_id)
      SELECT oid,hid,performance_id,seat_id FROM hold_items WHERE hold_id=hid;
  END IF;
  RETURN save_booking('checkout',key_text,booking_details(oid,true));
END $$;

-- Lock the affected inventory first, then its holds. Match the old hold ID
-- when clearing ownership so a late sweep cannot erase a replacement.
CREATE FUNCTION end_holds(targets uuid[], voluntary boolean) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE ended uuid[]; moment timestamptz;
BEGIN
  IF coalesce(cardinality(targets),0)=0 THEN RETURN 0; END IF;
  PERFORM seat_id FROM performance_seats WHERE hold_id=ANY(targets)
    ORDER BY performance_id,seat_id FOR UPDATE;
  PERFORM id FROM holds WHERE id=ANY(targets) ORDER BY id FOR UPDATE;
  moment := clock_timestamp();
  WITH finished AS (
    UPDATE holds SET status=CASE WHEN expires_at<=moment THEN 'expired' ELSE 'released' END
    WHERE id=ANY(targets) AND status='active' AND (voluntary OR expires_at<=moment)
    RETURNING id
  ) SELECT array_agg(id) INTO ended FROM finished;
  UPDATE orders o SET status=CASE WHEN h.status='expired' THEN 'expired' ELSE 'cancelled' END
    FROM holds h WHERE h.id=ANY(ended) AND o.hold_id=h.id AND o.status='pending_payment';
  UPDATE performance_seats SET hold_id=NULL WHERE hold_id=ANY(ended);
  INSERT INTO outbox(destination,effect_key,kind,payload)
    SELECT 'availability','ended:'||h.id,'seats.'||h.status,
      jsonb_build_object('performanceId',h.performance_id,'seatIds',array_agg(i.seat_id ORDER BY i.seat_id))
    FROM holds h JOIN hold_items i ON i.hold_id=h.id WHERE h.id=ANY(ended) GROUP BY h.id;
  RETURN coalesce(cardinality(ended),0);
END $$;

CREATE FUNCTION release_hold(hid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE buyer uuid := lock_buyer();
BEGIN
  IF NOT EXISTS (SELECT FROM holds WHERE id=hid AND buyer_id=buyer) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404';
  END IF;
  PERFORM end_holds(ARRAY[hid],true);
  RETURN booking_details(hid,false);
END $$;

CREATE FUNCTION expire_booking_batch() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  -- One batch per transaction, regardless of how many schedulers are running.
  IF NOT pg_try_advisory_xact_lock(hashtext('ticketing.expire_booking_batch')) THEN RETURN 0; END IF;
  DELETE FROM request_keys WHERE (buyer_id,operation,request_key) IN (
    SELECT buyer_id,operation,request_key FROM request_keys
    WHERE expires_at<=statement_timestamp() AND operation IN ('reserve','checkout')
    ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  RETURN end_holds(ARRAY(SELECT id FROM holds WHERE status='active' AND expires_at<=statement_timestamp()
    ORDER BY expires_at,id LIMIT 100),false);
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
