-- Only the throwaway database created by run.js uses these demo rules.
-- Allow immediate check-in for the seeded shows, even weeks before showtime.
DO $$
DECLARE original text;
BEGIN
  SELECT pg_get_functiondef('ticketing.admission(uuid,uuid,bytea)'::regprocedure) INTO original;
  IF strpos(original,'p.starts_at-interval ''2 hours'' AS opens')=0 THEN
    RAISE EXCEPTION 'Review demo entry window';
  END IF;
  EXECUTE replace(original,'p.starts_at-interval ''2 hours'' AS opens','p.sales_open_at AS opens');
END $$;

CREATE FUNCTION guest_gates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  INSERT INTO host_members(host_id,user_id,role)
  SELECT id,NEW.id,'gate' FROM hosts WHERE id IN
    ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000015');
  RETURN NEW;
END $$;
CREATE TRIGGER demo_membership AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION guest_gates();

-- Only anonymous aggregates. No access to customer orders or admin actions.
CREATE VIEW demo_totals AS
SELECT (SELECT count(*) FROM tickets WHERE status='used') AS admitted,
       (SELECT count(*) FROM tickets WHERE status IN ('used','valid')) AS issued,
       coalesce(sum(host_minor),0) AS earnings,coalesce(sum(platform_minor),0) AS profit
FROM order_settlements WHERE currency='INR';
GRANT SELECT ON demo_totals TO demo_api;
