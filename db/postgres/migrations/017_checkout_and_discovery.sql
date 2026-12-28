-- Keep held seats and their original prices immutable. Snapshot one order-wide
-- coupon at checkout, so later expiry cannot change payments or refunds.
ALTER TABLE orders
  ADD COLUMN coupon_code text REFERENCES offers(code),
  ADD COLUMN coupon_discount_minor bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT valid_coupon_amount CHECK (
    (coupon_code IS NULL AND coupon_discount_minor=0) OR
    (coupon_code IS NOT NULL AND coupon_discount_minor>0));

-- Internal only. Apply basis points to ticket prices after any seat discounts.
-- Round once to the nearest minor unit. Fees and taxes are never discounted.
CREATE FUNCTION coupon_savings(hid uuid, requested text) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE savings bigint; moment timestamptz := clock_timestamp();
BEGIN
  IF requested IS NULL THEN RETURN 0; END IF;
  SELECT round(sum((i.price_minor-i.discount_minor)::numeric)*o.discount_bps/10000)
    INTO savings FROM hold_items i JOIN performances p ON p.id=i.performance_id
    JOIN offers o ON o.code=requested AND (o.event_id IS NULL OR o.event_id=p.event_id)
    WHERE i.hold_id=hid AND o.starts_at<=moment AND moment<o.ends_at
    GROUP BY o.discount_bps;
  IF coalesce(savings,0)<=0 THEN
    RAISE EXCEPTION 'COUPON_UNAVAILABLE' USING ERRCODE='TM409';
  END IF;
  RETURN savings;
END $$;

CREATE FUNCTION preview_coupon(hid uuid, requested text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE held holds; savings bigint; subtotal bigint;
BEGIN
  SELECT * INTO held FROM holds WHERE id=hid AND buyer_id=actor_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  IF held.status<>'active' OR held.expires_at<=clock_timestamp() OR
    EXISTS(SELECT FROM orders WHERE hold_id=hid) THEN
    RAISE EXCEPTION 'HOLD_INACTIVE' USING ERRCODE='TM409';
  END IF;
  PERFORM check_sale(held.performance_id);
  savings := coupon_savings(hid,requested);
  SELECT sum(line_total_minor) INTO subtotal FROM hold_items WHERE hold_id=hid;
  RETURN jsonb_build_object('holdId',hid,'couponCode',requested,'currency',held.currency,
    'subtotalMinor',subtotal,'couponDiscountMinor',savings,'totalMinor',subtotal-savings);
END $$;

CREATE OR REPLACE FUNCTION guard_order() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing,pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending_payment' OR
       NEW.coupon_discount_minor IS DISTINCT FROM coupon_savings(NEW.hold_id,NEW.coupon_code) OR
       NEW.total_minor + NEW.coupon_discount_minor IS DISTINCT FROM
       (SELECT sum(line_total_minor) FROM hold_items WHERE hold_id = NEW.hold_id) THEN
      RAISE EXCEPTION 'Order must start pending and match the full quote' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (NEW.id,NEW.hold_id,NEW.buyer_id,NEW.performance_id,NEW.currency,NEW.total_minor,NEW.coupon_code,NEW.coupon_discount_minor)
        IS DISTINCT FROM
       (OLD.id,OLD.hold_id,OLD.buyer_id,OLD.performance_id,OLD.currency,OLD.total_minor,OLD.coupon_code,OLD.coupon_discount_minor) THEN
      RAISE EXCEPTION 'Cannot change order identity or amount' USING ERRCODE = '23514';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT
       ((OLD.status = 'pending_payment' AND NEW.status IN ('confirmed','expired','cancelled'))
         OR (OLD.status = 'confirmed' AND NEW.status = 'refunded')) THEN
      RAISE EXCEPTION 'Invalid order transition' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'confirmed' AND NEW.total_minor > 0
       AND NOT EXISTS (SELECT 1 FROM payment_attempts
                       WHERE order_id = NEW.id AND status = 'captured') THEN
      RAISE EXCEPTION 'Missing captured payment' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION booking_details(resource uuid, as_order boolean) RETURNS jsonb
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
    'currency',h.currency,'totalMinor',coalesce(o.total_minor,q.total),'items',q.items)
    || CASE WHEN o.coupon_code IS NULL THEN '{}'::jsonb ELSE
      jsonb_build_object('couponCode',o.coupon_code,'couponDiscountMinor',o.coupon_discount_minor,
        'subtotalMinor',q.total) END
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

CREATE FUNCTION start_checkout(hid uuid, key_text text, fingerprint bytea, requested text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE buyer uuid := lock_buyer(); replay jsonb; held holds; show performances; oid uuid; moment timestamptz; existing_code text; savings bigint;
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
  SELECT id,coupon_code INTO oid,existing_code FROM orders WHERE hold_id=hid;
  IF NOT FOUND THEN
    savings := coupon_savings(hid,requested);
    INSERT INTO orders(hold_id,buyer_id,performance_id,currency,total_minor,coupon_code,coupon_discount_minor)
      SELECT hid,buyer,held.performance_id,held.currency,sum(line_total_minor)-savings,requested,savings
      FROM hold_items WHERE hold_id=hid RETURNING id INTO oid;
    INSERT INTO order_items(order_id,hold_id,performance_id,seat_id)
      SELECT oid,hid,performance_id,seat_id FROM hold_items WHERE hold_id=hid;
  ELSIF existing_code IS DISTINCT FROM requested THEN
    RAISE EXCEPTION 'ORDER_ALREADY_PRICED' USING ERRCODE='TM409';
  END IF;
  RETURN save_booking('checkout',key_text,booking_details(oid,true));
END $$;

-- Older clients still use the original signature.
CREATE OR REPLACE FUNCTION start_checkout(hid uuid, key_text text, fingerprint bytea) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT start_checkout(hid,key_text,fingerprint,NULL)
$$;

-- Publishing and enqueueing are atomic. During index lag, first pages must
-- include newly published shows even when the cache contains an empty result.
CREATE INDEX search_publications_waiting ON outbox(id)
  WHERE destination='search' AND kind='event.published' AND completed_at IS NULL;
CREATE FUNCTION publication_pending() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT EXISTS(SELECT FROM outbox WHERE destination='search'
    AND kind='event.published' AND completed_at IS NULL)
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
