-- Use a dedicated migration owner. The public API role must never inherit it.
-- Trusted backend code sets ticketing.actor_id transaction-locally after authentication.
REVOKE ALL ON SCHEMA ticketing FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
CREATE FUNCTION actor_id() RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('ticketing.actor_id', true), '')::uuid $$;
REVOKE ALL ON FUNCTION actor_id() FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'ticketing' LOOP
    EXECUTE format('ALTER TABLE ticketing.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ticketing.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY maintenance ON ticketing.%I TO %I USING (true) WITH CHECK (true)', t, current_user);
  END LOOP;
END $$;

CREATE POLICY own_account ON users FOR SELECT USING (id = (SELECT actor_id()));
CREATE POLICY own_profile ON user_profiles USING (user_id = (SELECT actor_id()));
CREATE POLICY own_roles ON user_roles FOR SELECT USING (user_id = (SELECT actor_id()));
CREATE POLICY own_memberships ON host_members FOR SELECT USING (user_id = (SELECT actor_id()));
CREATE POLICY listed_or_member ON hosts FOR SELECT USING (
  status = 'verified' OR id IN (SELECT host_id FROM host_members WHERE user_id = (SELECT actor_id()))
);
CREATE POLICY event_visibility ON events FOR SELECT USING (
  (status = 'published' AND host_id IN (SELECT id FROM hosts WHERE status = 'verified'))
  OR host_id IN (SELECT host_id FROM host_members WHERE user_id = (SELECT actor_id()))
);
CREATE POLICY edit_draft ON events FOR UPDATE USING (
  status = 'draft' AND host_id IN (
    SELECT host_id FROM host_members WHERE user_id = (SELECT actor_id()) AND role IN ('editor','owner')
  )
) WITH CHECK (status = 'draft');
CREATE POLICY own_favorites ON favorites USING (user_id = (SELECT actor_id()))
  WITH CHECK (user_id = (SELECT actor_id()) AND EXISTS (
    SELECT 1 FROM events WHERE id = event_id AND status = 'published'
  ));
CREATE POLICY own_reviews ON reviews FOR SELECT USING (user_id = (SELECT actor_id()));
CREATE POLICY own_holds ON holds FOR SELECT USING (buyer_id = (SELECT actor_id()));
CREATE POLICY own_orders ON orders FOR SELECT USING (buyer_id = (SELECT actor_id()));
CREATE POLICY own_hold_items ON hold_items FOR SELECT USING (hold_id IN (SELECT id FROM holds));
CREATE POLICY own_order_items ON order_items FOR SELECT USING (order_id IN (SELECT id FROM orders));
CREATE POLICY own_tickets ON tickets FOR SELECT USING (order_id IN (SELECT id FROM orders));
CREATE POLICY host_finance ON payouts FOR SELECT USING (host_id IN (
  SELECT host_id FROM host_members WHERE user_id = (SELECT actor_id()) AND role IN ('owner','finance')
));

-- Owner-executed, read-only projections. Never expose buyer, order, token or hold IDs.
CREATE VIEW public_performances WITH (security_barrier=true) AS
SELECT p.id, p.event_id, p.starts_at, p.ends_at, p.sales_open_at, p.sales_close_at,
       p.currency, p.price_version, p.status, p.map_id, v.id AS venue_id, v.name AS venue,
       v.city, v.street_address, v.country_code, v.time_zone, h.name AS hall
FROM performances p JOIN events e ON e.id = p.event_id JOIN hosts org ON org.id = e.host_id
JOIN seat_maps m ON m.id = p.map_id JOIN halls h ON h.id = m.hall_id JOIN venues v ON v.id = h.venue_id
WHERE org.status = 'verified' AND e.status = 'published' AND p.status IN ('on_sale','paused');

CREATE VIEW public_inventory WITH (security_barrier=true) AS
SELECT s.performance_id, s.seat_id, a.section, a.row_label, a.seat_label, a.accessible,
       t.name AS tier, t.price_minor, p.currency,
       (p.status = 'on_sale' AND statement_timestamp() >= p.sales_open_at
        AND statement_timestamp() < p.sales_close_at AND s.order_id IS NULL
        AND (s.hold_id IS NULL OR h.status IN ('expired','released')
             OR h.expires_at <= statement_timestamp())) AS available
FROM performance_seats s JOIN public_performances p ON p.id = s.performance_id
JOIN seats a ON a.id = s.seat_id
JOIN price_tiers t ON t.performance_id = s.performance_id AND t.id = s.tier_id
LEFT JOIN holds h ON h.id = s.hold_id;

CREATE VIEW public_reviews WITH (security_barrier=true) AS
SELECT r.id, r.event_id, r.host_id, r.rating, r.body, r.created_at
FROM reviews r LEFT JOIN events e ON e.id = r.event_id
JOIN hosts h ON h.id = coalesce(r.host_id,e.host_id)
WHERE r.status = 'approved' AND h.status = 'verified' AND (r.event_id IS NULL OR e.status = 'published');
