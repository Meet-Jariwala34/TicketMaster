-- Run one SELECT at a time against your local development database.
SELECT table_name, table_type FROM information_schema.tables
WHERE table_schema='ticketing' AND table_name <> 'schema_migrations' ORDER BY table_name;

SELECT p.venue, p.starts_at AT TIME ZONE p.time_zone AS local_start,
       i.row_label || i.seat_label AS seat, i.price_minor, i.currency, i.available
FROM ticketing.public_inventory i
JOIN ticketing.public_performances p ON p.id=i.performance_id
ORDER BY local_start, seat LIMIT 100;

-- No rows should be returned. Used tickets still occupy their seats.
SELECT performance_id,seat_id,count(*) FROM ticketing.tickets
WHERE status IN ('valid','used') GROUP BY performance_id,seat_id HAVING count(*)>1;
