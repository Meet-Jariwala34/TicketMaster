-- Bind a hold to the same buyer, performance and deadline through checkout.
CREATE FUNCTION guard_hold() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' OR NEW.expires_at <= clock_timestamp() OR NOT EXISTS (
      SELECT 1 FROM users u JOIN user_roles r ON u.id=r.user_id
      WHERE u.id=NEW.buyer_id AND u.status='active' AND r.role='buyer'
    ) THEN
      RAISE EXCEPTION 'Reservation requires an active buyer and deadline' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM performances p JOIN events e ON e.id=p.event_id JOIN hosts h ON h.id=e.host_id
      WHERE p.id=NEW.performance_id AND p.status='on_sale' AND e.status='published' AND h.status='verified'
        AND p.price_version=NEW.price_version AND p.sales_open_at<=clock_timestamp()
        AND p.sales_close_at>clock_timestamp()
    ) THEN
      RAISE EXCEPTION 'Performance is unavailable or price version is stale' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (NEW.id,NEW.buyer_id,NEW.performance_id,NEW.created_at,NEW.price_version,NEW.currency)
        IS DISTINCT FROM
       (OLD.id,OLD.buyer_id,OLD.performance_id,OLD.created_at,OLD.price_version,OLD.currency)
       OR OLD.status <> 'active' OR NEW.expires_at > OLD.expires_at
       OR (NEW.status='expired' AND NEW.expires_at>clock_timestamp())
       OR (NEW.status='converted' AND NOT EXISTS (
         SELECT 1 FROM orders WHERE hold_id=NEW.id AND status='confirmed'
       )) THEN
      RAISE EXCEPTION 'Invalid hold transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_hold BEFORE INSERT OR UPDATE ON holds
  FOR EACH ROW EXECUTE FUNCTION guard_hold();

CREATE FUNCTION guard_quote() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  PERFORM 1 FROM holds WHERE id=NEW.hold_id AND status='active'
    AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM orders WHERE hold_id=NEW.hold_id)
    OR NOT EXISTS (
      SELECT 1 FROM performance_seats s JOIN price_tiers t ON (t.performance_id,t.id)=(s.performance_id,s.tier_id)
      WHERE s.performance_id=NEW.performance_id AND s.seat_id=NEW.seat_id AND t.price_minor=NEW.price_minor
    ) THEN
    RAISE EXCEPTION 'Quote is closed or price does not match the current tier' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_quote BEFORE INSERT ON hold_items FOR EACH ROW EXECUTE FUNCTION guard_quote();

CREATE FUNCTION check_checkout() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  PERFORM 1 FROM holds WHERE id=NEW.hold_id AND status='active'
    AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR EXISTS (
    SELECT 1 FROM hold_items i JOIN performance_seats s USING (performance_id,seat_id)
      WHERE i.hold_id=NEW.hold_id AND s.hold_id IS DISTINCT FROM i.hold_id
  ) THEN
    RAISE EXCEPTION 'Checkout requires ownership of every seat' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_checkout BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION check_checkout();

CREATE FUNCTION guard_attempt() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  IF (NEW.id,NEW.order_id,NEW.amount_minor,NEW.currency,NEW.provider,NEW.provider_key)
    IS DISTINCT FROM (OLD.id,OLD.order_id,OLD.amount_minor,OLD.currency,OLD.provider,OLD.provider_key)
    OR (OLD.provider_payment_id IS NOT NULL AND NEW.provider_payment_id IS DISTINCT FROM OLD.provider_payment_id)
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status='pending' AND NEW.status IN ('authorized','captured','failed','voided')) OR
      (OLD.status='authorized' AND NEW.status IN ('captured','failed','voided')) OR
      (OLD.status='captured' AND NEW.status='refunded')
    )) THEN
    RAISE EXCEPTION 'Invalid payment transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_payment BEFORE UPDATE ON payment_attempts FOR EACH ROW EXECUTE FUNCTION guard_attempt();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
