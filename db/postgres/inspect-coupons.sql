-- Run as the local development owner. This script changes no data.
BEGIN READ ONLY;
SELECT o.code, o.discount_bps/100.0 AS discount_percent,
       coalesce(e.title,'All events') AS applies_to, o.starts_at, o.ends_at,
       now()>=o.starts_at AND now()<o.ends_at AS active
FROM ticketing.offers o LEFT JOIN ticketing.events e ON e.id=o.event_id
ORDER BY o.starts_at DESC LIMIT 20;

SELECT id AS order_id, status, currency, coupon_code,
       total_minor+coupon_discount_minor AS subtotal_minor,
       coupon_discount_minor, total_minor
FROM ticketing.orders WHERE coupon_code IS NOT NULL
ORDER BY created_at DESC LIMIT 20;

SELECT title,host_name,city,local_day,starts_at,performance_id
FROM ticketing.discovery_rows(NULL) ORDER BY starts_at LIMIT 50;
SELECT ticketing.publication_pending() AS search_publication_waiting;
COMMIT;
