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

-- No direct writes to host memberships, seat inventory, audit or outbox tables.
GRANT SELECT ON ticketing.venues, ticketing.halls, ticketing.seat_maps,
  ticketing.seats, ticketing.performances, ticketing.price_tiers TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.create_host(jsonb), ticketing.update_host(uuid,jsonb),
  ticketing.manage_member(uuid,uuid,text),
  ticketing.list_members(uuid,uuid,int), ticketing.create_venue(uuid,jsonb),
  ticketing.add_hall(uuid,jsonb), ticketing.edit_venue(uuid,jsonb),
  ticketing.new_event(uuid,jsonb), ticketing.edit_event(uuid,bigint,jsonb),
  ticketing.schedule_performance(uuid,bigint,jsonb), ticketing.remove_performance(uuid,bigint,uuid),
  ticketing.archive_draft(uuid,bigint), ticketing.publish_event(uuid,bigint) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.discovery_rows(uuid[]) TO :runtime;

-- No raw inventory, order, or request key writes.
GRANT EXECUTE ON FUNCTION ticketing.reserve_seats(uuid,uuid[],int,text,bytea),
  ticketing.start_checkout(uuid,text,bytea),ticketing.release_hold(uuid),
  ticketing.booking_details(uuid,boolean),ticketing.expire_booking_batch() TO :runtime;

GRANT EXECUTE ON FUNCTION ticketing.begin_payment(uuid,text,text,bytea),
  ticketing.payment_state(uuid,uuid), ticketing.checkout_progress(uuid), ticketing.accept_payment_event(text,jsonb),
  ticketing.ticket_info(uuid), ticketing.match_passes(uuid,jsonb) TO :runtime;

-- Retire the pre-challenge grant on previously initialized databases.
REVOKE EXECUTE ON FUNCTION ticketing.admin_verify_host(uuid,text) FROM :runtime;
GRANT EXECUTE ON FUNCTION ticketing.staff_request(bytea,text,jsonb),
  ticketing.host_sales(uuid,jsonb) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.host_event_report(uuid,uuid),
  ticketing.host_bookings(uuid,uuid,uuid,int),ticketing.host_booking_amounts(uuid,uuid,uuid,int) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.service_health(),ticketing.admin_health(bytea),
  ticketing.record_traced_event(text,jsonb,text) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.preview_coupon(uuid,text),ticketing.start_checkout(uuid,text,bytea,text),
  ticketing.publication_pending() TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.customer_change(text,jsonb,bytea),
  ticketing.customer_sessions(bytea,uuid),ticketing.customer_close(text) TO :runtime;
GRANT SELECT ON ticketing.event_thumbnails TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.save_thumbnail(uuid,bigint,bytea) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.admission(uuid,uuid,bytea) TO :runtime;
