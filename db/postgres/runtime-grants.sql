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
GRANT EXECUTE ON FUNCTION ticketing.auth_register(text,text,text), ticketing.auth_lookup(text),
  ticketing.auth_login(text,text,bytea,bytea), ticketing.auth_user(bytea),
  ticketing.auth_rotate(bytea,bytea,bytea), ticketing.auth_logout(bytea,bytea),
  ticketing.auth_request_reset(text,bytea), ticketing.auth_reset(bytea,text) TO :runtime;
