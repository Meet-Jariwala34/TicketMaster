-- Payment processing runs on the primary. The API can start an attempt, store
-- verified evidence and read the buyer's own receipts. Only the worker settles.
ALTER TABLE payment_attempts
  ADD COLUMN checkout_url text,
  ADD COLUMN check_after timestamptz DEFAULT now(),
  ADD COLUMN checks integer NOT NULL DEFAULT 0;
ALTER TABLE payment_inbox ADD COLUMN result text;
ALTER TABLE refunds ADD COLUMN check_after timestamptz DEFAULT now(),
  ADD COLUMN checks integer NOT NULL DEFAULT 0;

CREATE INDEX checkout_due ON payment_attempts(check_after,id)
  WHERE provider='stripe' AND status='pending';
CREATE INDEX refunds_due ON refunds(check_after,id) WHERE status='pending';

CREATE FUNCTION payment_state(oid uuid, aid uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT jsonb_build_object(
    'id',CASE WHEN o.total_minor=0 AND f.provider IS NOT NULL THEN o.id ELSE a.id END,
    'orderId',o.id,'amountMinor',o.total_minor,'currency',o.currency,
    'provider',coalesce(a.provider,f.provider),
    'status',CASE WHEN f.provider IS NOT NULL THEN
      CASE WHEN o.status='confirmed' THEN 'free' WHEN f.processed_at IS NULL THEN 'pending' ELSE 'failed' END
      ELSE a.status END,
    'orderStatus',CASE WHEN o.status='pending_payment' AND h.expires_at<=statement_timestamp()
      THEN 'expired' ELSE o.status END,
    'refundStatus',r.status,'expiresAt',h.expires_at,
    'checkoutUrl',CASE WHEN o.status='pending_payment' AND h.status='active'
      AND h.expires_at>statement_timestamp() AND a.status='pending' THEN a.checkout_url END)
  FROM orders o JOIN holds h ON h.id=o.hold_id
  LEFT JOIN LATERAL (SELECT * FROM payment_attempts WHERE order_id=o.id
    AND (aid IS NULL OR id=aid) ORDER BY created_at DESC,id DESC LIMIT 1) a ON true
  LEFT JOIN refunds r ON r.attempt_id=a.id
  LEFT JOIN payment_inbox f ON f.provider='free' AND f.provider_event_id=o.id::text
  WHERE o.id=oid AND o.buyer_id=actor_id()
$$;

CREATE FUNCTION begin_payment(oid uuid, gateway text, key_text text, fingerprint bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE buyer uuid := lock_buyer(); receipt jsonb; sale orders; held holds; show performances;
  a payment_attempts; aid uuid; moment timestamptz;
BEGIN
  IF gateway NOT IN ('local','stripe') THEN RAISE EXCEPTION 'INVALID_PROVIDER' USING ERRCODE='TM400'; END IF;
  receipt:=claim_booking('payment',key_text,fingerprint);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT * INTO sale FROM orders WHERE id=oid AND buyer_id=buyer;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  show:=check_sale(sale.performance_id);
  PERFORM s.seat_id FROM performance_seats s JOIN order_items i USING(performance_id,seat_id)
    WHERE i.order_id=oid ORDER BY s.seat_id FOR UPDATE OF s;
  SELECT * INTO STRICT held FROM holds WHERE id=sale.hold_id FOR UPDATE;
  SELECT * INTO STRICT sale FROM orders WHERE id=oid FOR UPDATE;
  moment:=clock_timestamp();
  IF sale.status<>'pending_payment' OR held.status<>'active' OR held.expires_at<=moment
     OR moment<show.sales_open_at OR moment>=least(show.sales_close_at,show.starts_at)
     OR EXISTS (SELECT FROM hold_items i JOIN performance_seats s USING(performance_id,seat_id)
       WHERE i.hold_id=held.id AND s.hold_id IS DISTINCT FROM held.id) THEN
    RAISE EXCEPTION 'ORDER_INACTIVE' USING ERRCODE='TM409';
  END IF;
  IF sale.total_minor=0 THEN
    -- Complimentary seats use the same settlement checks, without a fake charge.
    INSERT INTO payment_inbox(provider,provider_event_id,provider_payment_id,event_kind,payload)
      VALUES('free',oid::text,oid::text,'free',jsonb_build_object('orderId',oid)) ON CONFLICT DO NOTHING;
  ELSE
    SELECT * INTO a FROM payment_attempts WHERE order_id=oid AND status IN ('pending','authorized','captured','refunded');
    IF FOUND THEN
      IF a.provider<>gateway OR a.status<>'pending' THEN
        RAISE EXCEPTION 'PAYMENT_IN_PROGRESS' USING ERRCODE='TM409';
      END IF;
    ELSE
      aid:=gen_random_uuid();
      INSERT INTO payment_attempts(id,order_id,amount_minor,currency,provider,provider_key,provider_payment_id)
        VALUES(aid,oid,sale.total_minor,sale.currency,gateway,'pay:'||aid,
          CASE WHEN gateway='local' THEN 'local_'||aid END);
    END IF;
  END IF;
  -- Never cache a hosted checkout URL in an idempotent receipt.
  RETURN save_booking('payment',key_text,payment_state(oid)-'checkoutUrl');
END $$;

-- The caller authenticates raw bytes first. Store only normalized fields.
CREATE FUNCTION accept_payment_event(gateway text, proof jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  IF gateway NOT IN ('local','stripe') OR proof->>'kind' NOT IN ('captured','failed') THEN
    RAISE EXCEPTION 'INVALID_EVENT' USING ERRCODE='TM400';
  END IF;
  INSERT INTO payment_inbox(provider,provider_event_id,provider_payment_id,event_kind,payload)
    VALUES(gateway,proof->>'id',proof->>'reference',proof->>'kind',proof) ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN true; END IF;
  IF NOT EXISTS(SELECT FROM payment_inbox WHERE provider=gateway
      AND provider_event_id=proof->>'id' AND payload=proof) THEN
    RAISE EXCEPTION 'EVENT_CONFLICT' USING ERRCODE='TM409';
  END IF;
  RETURN false;
END $$;

CREATE FUNCTION next_payment_event(gateway text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT provider_event_id FROM payment_inbox
    WHERE processed_at IS NULL AND provider=gateway
    ORDER BY received_at,provider_event_id LIMIT 1 FOR UPDATE SKIP LOCKED
$$;

-- Call within the same transaction as next_payment_event. Seat locks follow
-- Phase 6 order. Re-read the clock and ownership after all lock waits.
CREATE FUNCTION apply_payment(gateway text, eid text, passes jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE msg payment_inbox; sale orders; held holds; a payment_attempts;
  host uuid; eligible boolean; moment timestamptz; changed int; quantity int;
BEGIN
  SELECT * INTO STRICT msg FROM payment_inbox WHERE provider=gateway AND provider_event_id=eid FOR UPDATE;
  IF msg.processed_at IS NOT NULL THEN RETURN msg.result; END IF;
  SELECT * INTO sale FROM orders WHERE id=(msg.payload->>'orderId')::uuid;
  IF NOT FOUND THEN RETURN 'review'; END IF;

  SELECT org.id,p.status='on_sale' AND e.status='published' AND org.status='verified'
    INTO host,eligible FROM performances p JOIN events e ON e.id=p.event_id
    JOIN hosts org ON org.id=e.host_id WHERE p.id=sale.performance_id FOR SHARE OF p,e,org;
  PERFORM s.seat_id FROM performance_seats s JOIN order_items i USING(performance_id,seat_id)
    WHERE i.order_id=sale.id ORDER BY s.seat_id FOR UPDATE OF s;
  GET DIAGNOSTICS quantity=ROW_COUNT;
  SELECT * INTO STRICT held FROM holds WHERE id=sale.hold_id FOR UPDATE;
  SELECT * INTO STRICT sale FROM orders WHERE hold_id=held.id FOR UPDATE;
  IF gateway='free' THEN
    IF sale.total_minor<>0 OR eid<>sale.id::text OR msg.event_kind<>'free' THEN RETURN 'review'; END IF;
  ELSE
    SELECT * INTO a FROM payment_attempts WHERE id=(msg.payload->>'attemptId')::uuid
      AND order_id=sale.id AND provider=gateway FOR UPDATE;
    IF NOT FOUND OR a.provider_payment_id IS DISTINCT FROM msg.provider_payment_id
        OR a.currency IS DISTINCT FROM msg.payload->>'currency'
        OR a.amount_minor IS DISTINCT FROM (msg.payload->>'amountMinor')::bigint THEN RETURN 'review'; END IF;
    IF a.status IN ('captured','refunded') THEN RETURN 'duplicate'; END IF;
    IF a.status<>'pending' THEN RETURN CASE WHEN msg.event_kind='failed' THEN 'duplicate' ELSE 'review' END; END IF;
    IF msg.event_kind='failed' THEN
      UPDATE payment_attempts SET status='failed',checkout_url=NULL WHERE id=a.id;
      RETURN 'failed';
    END IF;
    IF msg.event_kind<>'captured' THEN RETURN 'review'; END IF;
    UPDATE payment_attempts SET status='captured',checkout_url=NULL WHERE id=a.id;
    INSERT INTO ledger_entries(host_id,attempt_id,effect_key,kind,amount_minor,currency)
      VALUES(host,a.id,'sale:'||a.id,'sale',a.amount_minor,a.currency);
  END IF;

  moment:=clock_timestamp();
  IF NOT eligible OR sale.status<>'pending_payment' OR held.status<>'active' OR held.expires_at<=moment
    OR NOT EXISTS(SELECT FROM performances WHERE id=sale.performance_id AND sales_open_at<=moment
      AND least(sales_close_at,starts_at)>moment)
    OR EXISTS(SELECT FROM hold_items i JOIN performance_seats s USING(performance_id,seat_id)
      WHERE i.hold_id=held.id AND s.hold_id IS DISTINCT FROM held.id) THEN
    IF held.status='active' THEN PERFORM end_holds(ARRAY[held.id],true); END IF;
    IF gateway='free' THEN RETURN 'inactive'; END IF;
    INSERT INTO refunds(attempt_id,provider_key,reason)
      VALUES(a.id,'refund:'||a.id,'lost_ownership') ON CONFLICT(attempt_id) DO NOTHING;
    RETURN 'refund_pending';
  END IF;

  UPDATE orders SET status='confirmed' WHERE id=sale.id;
  UPDATE performance_seats SET hold_id=NULL,order_id=sale.id WHERE hold_id=held.id;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>quantity OR changed=0 THEN RAISE EXCEPTION 'Incomplete seat group' USING ERRCODE='23514'; END IF;
  UPDATE holds SET status='converted' WHERE id=held.id;
  INSERT INTO tickets(id,order_id,performance_id,seat_id,token_digest)
    SELECT (passes->n->>'id')::uuid,sale.id,sale.performance_id,seat_id,decode(passes->n->>'digest','hex')
    FROM (SELECT seat_id,(row_number() OVER (ORDER BY seat_id)-1)::int n
          FROM order_items WHERE order_id=sale.id) slots;
  INSERT INTO outbox(destination,effect_key,kind,payload) VALUES
    ('receipts','confirmed:'||sale.id,'order.confirmed',jsonb_build_object('orderId',sale.id)),
    ('availability','sold:'||sale.id,'seats.sold',jsonb_build_object('performanceId',sale.performance_id,
      'seatIds',(SELECT jsonb_agg(seat_id) FROM order_items WHERE order_id=sale.id)));
  -- Fire the Phase 2 completeness check while still inside the narrow grant.
  SET CONSTRAINTS full_sale IMMEDIATE;
  SET CONSTRAINTS full_sale DEFERRED;
  RETURN 'confirmed';
END $$;

CREATE FUNCTION settle_payment(gateway text, eid text, passes jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE outcome text;
BEGIN
  outcome:=apply_payment(gateway,eid,passes);
  UPDATE payment_inbox SET processed_at=clock_timestamp(),result=outcome
    WHERE provider=gateway AND provider_event_id=eid AND processed_at IS NULL;
  IF outcome='review' THEN
    INSERT INTO outbox(destination,effect_key,kind,payload)
      VALUES('operations',gateway||':'||eid,'payment.review',jsonb_build_object('provider',gateway,'eventId',eid))
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN outcome;
END $$;

-- Lease a provider operation briefly. Do not hold a database lock during I/O.
-- A missed callback is recovered from the same hosted session.
CREATE FUNCTION payment_job(gateway text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE job jsonb;
BEGIN
  WITH next AS (
    SELECT r.id FROM refunds r JOIN payment_attempts a ON a.id=r.attempt_id
    WHERE r.status='pending' AND a.provider=gateway AND r.check_after<=statement_timestamp()
    ORDER BY r.check_after,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED
  ), leased AS (
    UPDATE refunds r SET checks=checks+1,check_after=clock_timestamp()+interval '45 seconds'
      FROM next WHERE r.id=next.id RETURNING r.*
  ) SELECT jsonb_build_object('type','refund','id',r.id,'key',r.provider_key,
      'reference',a.provider_payment_id,'amountMinor',a.amount_minor,'checks',r.checks)
    INTO job FROM leased r JOIN payment_attempts a ON a.id=r.attempt_id;
  IF job IS NOT NULL OR gateway<>'stripe' THEN RETURN job; END IF;
  WITH next AS (
    SELECT id FROM payment_attempts WHERE provider='stripe' AND status='pending'
      AND check_after<=statement_timestamp() ORDER BY check_after,id LIMIT 1 FOR UPDATE SKIP LOCKED
  ), leased AS (
    UPDATE payment_attempts a SET checks=checks+1,check_after=clock_timestamp()+interval '45 seconds'
      FROM next WHERE a.id=next.id RETURNING a.*
  ) SELECT jsonb_build_object('type','checkout','id',a.id,'orderId',o.id,'key',a.provider_key,
      'reference',a.provider_payment_id,'currency',a.currency,'amountMinor',a.amount_minor,
      'checks',a.checks,'eventId',p.event_id,'performanceId',p.id,
      'live',h.status='active' AND h.expires_at>clock_timestamp() AND o.status='pending_payment')
    INTO job FROM leased a JOIN orders o ON a.order_id=o.id JOIN holds h ON h.id=o.hold_id
    JOIN performances p ON p.id=o.performance_id;
  RETURN job;
END $$;

CREATE FUNCTION checkout_session(aid uuid, reference text, link text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  UPDATE payment_attempts SET provider_payment_id=reference,checkout_url=link,checks=0,
    check_after=clock_timestamp()+interval '15 seconds'
    WHERE id=aid AND provider='stripe' AND status='pending';
END $$;

CREATE FUNCTION finish_refund(rid uuid, reference text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE aid uuid;
BEGIN
  UPDATE refunds SET status='succeeded',provider_refund_id=reference
    WHERE id=rid AND status='pending' RETURNING attempt_id INTO aid;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE payment_attempts SET status='refunded' WHERE id=aid AND status='captured';
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid refund' USING ERRCODE='23514'; END IF;
  INSERT INTO ledger_entries(host_id,attempt_id,effect_key,kind,amount_minor,currency)
    SELECT host_id,aid,'refund:'||aid,'refund',-amount_minor,currency
      FROM ledger_entries WHERE effect_key='sale:'||aid;
END $$;

-- Bound failed calls. Unresolved provider results require operator review.
CREATE FUNCTION defer_payment_job(job_type text, job_id uuid, generation int, terminal boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE retry_at timestamptz := clock_timestamp()+least(300,2^least(generation,9))*interval '1 second';
BEGIN
  IF terminal THEN retry_at:=NULL; END IF;
  IF job_type='checkout' THEN
    UPDATE payment_attempts SET check_after=retry_at
      WHERE id=job_id AND checks=generation AND status='pending';
  ELSE
    UPDATE refunds SET check_after=retry_at
      WHERE id=job_id AND checks=generation AND status='pending';
  END IF;
  IF FOUND AND terminal THEN
    INSERT INTO outbox(destination,effect_key,kind,payload)
      VALUES('operations',job_type||':'||job_id,'payment.review',jsonb_build_object('job',job_type,'id',job_id))
      ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- Project only this buyer's ticket fields from the host's private hall plan.
CREATE FUNCTION ticket_info(oid uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT coalesce(jsonb_agg(item),'[]'::jsonb) FROM (
    SELECT t.id,t.status,t.issued_at AS "issuedAt",s.section,s.row_label AS "row",s.seat_label AS label,
      o.id AS "orderId",e.title,e.id AS "eventId",p.starts_at AS "startsAt",v.time_zone AS "timeZone",
      v.name AS venue,v.city,h.name AS hall
    FROM tickets t JOIN orders o ON o.id=t.order_id
    JOIN performances p ON p.id=t.performance_id JOIN events e ON e.id=p.event_id
    JOIN seats s ON s.id=t.seat_id JOIN seat_maps m ON m.id=s.map_id JOIN halls h ON h.id=m.hall_id
    JOIN venues v ON v.id=h.venue_id
    WHERE t.order_id=oid AND o.buyer_id=actor_id() AND o.status='confirmed'
    ORDER BY s.section,s.row_label,s.seat_label
  ) item
$$;

-- Compare all codes for a single buyer without exposing stored digests.
CREATE FUNCTION match_passes(oid uuid, codes jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT count(*)=jsonb_array_length(codes) AND bool_and(t.token_digest=decode(c->>'digest','hex'))
    FROM jsonb_array_elements(codes) c JOIN tickets t ON t.id=(c->>'id')::uuid
    JOIN orders o ON o.id=t.order_id
    WHERE t.order_id=oid AND o.buyer_id=actor_id() AND o.status='confirmed' AND t.status='valid'
$$;

CREATE FUNCTION purge_payment_keys() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  DELETE FROM request_keys WHERE (buyer_id,operation,request_key) IN (
    SELECT buyer_id,operation,request_key FROM request_keys WHERE operation='payment' AND expires_at<=now()
      ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED)
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
