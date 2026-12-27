-- Run through db:grant with an existing, dedicated, non-owner runtime role.
GRANT USAGE ON SCHEMA ticketing TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.actor_id() TO :runtime;
GRANT SELECT ON ticketing.users, ticketing.user_profiles, ticketing.user_roles,
  ticketing.host_members, ticketing.hosts, ticketing.events,
  ticketing.public_performances, ticketing.public_inventory, ticketing.public_reviews,
  ticketing.holds, ticketing.hold_items, ticketing.orders, ticketing.order_items,
  ticketing.reviews, ticketing.payouts TO :runtime;
GRANT SELECT (id,order_id,performance_id,seat_id,status,issued_at,used_at) ON ticketing.tickets TO :runtime;
GRANT UPDATE (title,description,metadata,poster_asset_id) ON ticketing.events TO :runtime;
GRANT SELECT, INSERT, DELETE ON ticketing.favorites TO :runtime;
