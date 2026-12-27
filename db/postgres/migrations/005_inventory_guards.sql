-- These guards run on the authoritative inventory row, including after a lock wait.
-- A caller must still lock ALL requested seats in seat_id order in one transaction.
CREATE FUNCTION guard_inventory() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
DECLARE
  prior holds%ROWTYPE;
  target holds%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.hold_id IS NOT NULL OR NEW.order_id IS NOT NULL THEN
      RAISE EXCEPTION 'Inventory must start available' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.performance_id,NEW.seat_id,NEW.map_id) IS DISTINCT FROM
     (OLD.performance_id,OLD.seat_id,OLD.map_id) OR OLD.order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot reassign inventory or change a sold seat' USING ERRCODE = '23514';
  END IF;
  IF OLD.hold_id IS NOT NULL THEN
    SELECT * INTO STRICT prior FROM holds WHERE id = OLD.hold_id FOR SHARE;
  END IF;
  IF NEW.order_id IS NOT NULL THEN
    IF OLD.hold_id IS NULL OR prior.status <> 'active' OR prior.expires_at <= clock_timestamp()
       OR NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = NEW.order_id
                      AND o.hold_id = OLD.hold_id AND o.status = 'confirmed') THEN
      RAISE EXCEPTION 'Sale requires confirmed order for the live hold' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.hold_id IS DISTINCT FROM OLD.hold_id THEN
    IF OLD.hold_id IS NOT NULL AND prior.status = 'active' AND prior.expires_at > clock_timestamp() THEN
      RAISE EXCEPTION 'Seat already held' USING ERRCODE = '23514';
    END IF;
    IF NEW.hold_id IS NOT NULL THEN
      SELECT * INTO STRICT target FROM holds WHERE id = NEW.hold_id FOR SHARE;
      IF target.status <> 'active' OR target.expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'New hold must be live' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_inventory BEFORE INSERT OR UPDATE ON performance_seats
  FOR EACH ROW EXECUTE FUNCTION guard_inventory();

CREATE FUNCTION guard_order() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending_payment' OR NEW.total_minor IS DISTINCT FROM
       (SELECT sum(line_total_minor) FROM hold_items WHERE hold_id = NEW.hold_id) THEN
      RAISE EXCEPTION 'Order must start pending and match the full quote' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (NEW.id,NEW.hold_id,NEW.buyer_id,NEW.performance_id,NEW.currency,NEW.total_minor)
        IS DISTINCT FROM
       (OLD.id,OLD.hold_id,OLD.buyer_id,OLD.performance_id,OLD.currency,OLD.total_minor) THEN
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
CREATE TRIGGER check_order BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION guard_order();

CREATE FUNCTION guard_ticket() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.status <> 'valid' OR
     (OLD.order_id,OLD.performance_id,OLD.seat_id) IS DISTINCT FROM
     (NEW.order_id,NEW.performance_id,NEW.seat_id)) THEN
    RAISE EXCEPTION 'Invalid ticket transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> 'revoked' AND NOT EXISTS (
    SELECT 1 FROM performance_seats s JOIN orders o ON o.id = s.order_id
    WHERE s.performance_id = NEW.performance_id AND s.seat_id = NEW.seat_id
      AND o.id = NEW.order_id AND o.status = 'confirmed'
  ) THEN
    RAISE EXCEPTION 'Ticket must match the sold inventory and order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_ticket BEFORE INSERT OR UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION guard_ticket();

-- Order, seats and tickets are written in sequence but become visible together.
CREATE FUNCTION check_complete_sale() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,ticketing AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM holds WHERE id = NEW.hold_id AND status = 'converted')
     OR EXISTS (
       SELECT 1 FROM hold_items h
       WHERE h.hold_id = NEW.hold_id AND NOT EXISTS (
         SELECT 1 FROM tickets t WHERE t.order_id = NEW.id
           AND t.performance_id = h.performance_id AND t.seat_id = h.seat_id
           AND t.status IN ('valid','used')
       )
     ) THEN
    RAISE EXCEPTION 'Every quoted seat must be sold and ticketed together' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER full_sale AFTER UPDATE OF status ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status = 'confirmed' AND OLD.status <> 'confirmed')
  EXECUTE FUNCTION check_complete_sale();

CREATE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER fixed_quote BEFORE UPDATE OR DELETE ON hold_items FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER fixed_order_items BEFORE UPDATE OR DELETE ON order_items FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER fixed_ledger BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER fixed_audit BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION reject_mutation();
