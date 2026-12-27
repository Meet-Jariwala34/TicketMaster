-- VS Code, PostgreSQL extension, ticketing_dev as the local owner.
-- Run one query at a time. Replace the sample email if you changed it.

-- 05 and 20. The same user owns the host before and after verification.
SELECT h.id, h.name, h.kind, h.status, u.display_name, m.role
FROM ticketing.hosts h
JOIN ticketing.host_members m ON m.host_id = h.id
JOIN ticketing.users u ON u.id = m.user_id
WHERE u.email = 'host4@example.test'
ORDER BY h.created_at DESC;

-- 08. The plan contains 16 stalls and 6 balcony seats. Two are accessible.
SELECT v.name AS venue, h.name AS hall, s.map_id, s.section, s.row_label,
       count(*) AS seats, count(*) FILTER (WHERE s.accessible) AS accessible
FROM ticketing.venues v
JOIN ticketing.host_members hm ON hm.host_id = v.host_id
JOIN ticketing.users u ON hm.user_id = u.id
JOIN ticketing.halls h ON h.venue_id = v.id
JOIN ticketing.seat_maps m ON m.hall_id = h.id
JOIN ticketing.seats s ON s.map_id = m.id
WHERE u.email = 'host4@example.test'
GROUP BY v.name,h.name,s.map_id,s.section,s.row_label
ORDER BY s.map_id,s.row_label;

-- 14. The failed price check leaves a draft at version 2 with zero shows.
-- 18. Expect version 4 and two drafts. After 21, version 5 and two on_sale shows.
SELECT e.id, e.title, e.status, e.version, count(p.id) AS shows,
       count(p.id) FILTER (WHERE p.status='on_sale') AS on_sale
FROM ticketing.events e
JOIN ticketing.host_members m ON m.host_id = e.host_id
JOIN ticketing.users u ON u.id = m.user_id
LEFT JOIN ticketing.performances p ON p.event_id = e.id
WHERE u.email = 'host4@example.test'
GROUP BY e.id ORDER BY e.created_at DESC;

-- 21. Public inventory appears only after publishing. Expect four groups,
-- two sections per performance. INR 500 and 750 are stored as 50000 and 75000.
SELECT p.id, p.starts_at AT TIME ZONE p.time_zone AS local_start, p.city, p.hall,
       i.section, i.price_minor, i.currency, count(*) AS seats,
       count(*) FILTER (WHERE i.available) AS available
FROM ticketing.public_performances p
JOIN ticketing.public_inventory i ON i.performance_id = p.id
JOIN ticketing.events e ON e.id = p.event_id
JOIN ticketing.host_members m ON m.host_id = e.host_id
JOIN ticketing.users u ON u.id = m.user_id
WHERE u.email = 'host4@example.test'
GROUP BY p.id, local_start, p.city, p.hall, i.section, i.price_minor, i.currency
ORDER BY local_start,i.section;

-- 22. Each event has exactly one job per destination, even after the retry.
SELECT e.id, o.destination, o.kind, count(*) AS jobs
FROM ticketing.outbox o
JOIN ticketing.events e ON o.payload->>'id' = e.id::text
JOIN ticketing.host_members m ON m.host_id = e.host_id
JOIN ticketing.users u ON u.id = m.user_id
WHERE u.email = 'host4@example.test' AND o.kind = 'event.published'
GROUP BY e.id,o.destination,o.kind ORDER BY e.id,o.destination;

-- The local verification command has a null actor. API actions use a real actor.
SELECT a.created_at, a.action, a.target_id, a.actor_id, a.outcome
FROM ticketing.audit_log a
JOIN ticketing.host_members m ON m.host_id = a.target_id
  OR EXISTS (SELECT FROM ticketing.events e WHERE e.host_id=m.host_id AND e.id=a.target_id)
JOIN ticketing.users u ON u.id = m.user_id
WHERE u.email = 'host4@example.test' AND a.action IN ('host.verify','event.publish')
ORDER BY a.created_at DESC;
