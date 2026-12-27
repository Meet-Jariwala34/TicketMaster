-- In VS Code, connect to ticketing_dev as the local development owner.
-- Select and run one query at a time. These checks do not change any data.

-- Each row represents one show. Date and prices must match the same row.
SELECT title, host_name, performers, city, local_day, time_zone, currency, prices, trend
FROM ticketing.discovery_rows(NULL)
ORDER BY trend DESC, starts_at, event_id;

-- For the local demo, expect six distinct events from this host.
SELECT city, count(DISTINCT event_id) AS events, count(*) AS performances
FROM ticketing.discovery_rows(NULL)
WHERE host_id='00000000-0000-4000-8000-000000000015'
GROUP BY city ORDER BY city;

-- The Phase 5 worker owns only the search destination. Check retries and lag.
SELECT destination,
       count(*) FILTER (WHERE completed_at IS NOT NULL) AS completed,
       count(*) FILTER (WHERE completed_at IS NULL AND dead_at IS NULL) AS pending,
       count(*) FILTER (WHERE dead_at IS NOT NULL) AS dead,
       min(created_at) FILTER (WHERE completed_at IS NULL AND dead_at IS NULL) AS oldest_pending
FROM ticketing.outbox WHERE destination IN ('search','event_pages')
GROUP BY destination ORDER BY destination;

-- A repeated PUT should add no job. The DELETE should add one more.
SELECT o.id, o.kind, o.attempts, o.created_at, o.completed_at, o.dead_at, o.last_error
FROM ticketing.outbox o JOIN ticketing.events e ON e.id::text=o.payload->>'id'
WHERE o.destination='search' AND e.title='Afterglow'
  AND e.host_id='00000000-0000-4000-8000-000000000015'
ORDER BY o.id DESC LIMIT 10;

-- Change the email when using a different account in Thunder Client.
-- Expect one row after step 23 and zero after step 25.
SELECT e.title, f.created_at AS saved_at
FROM ticketing.favorites f JOIN ticketing.users u ON u.id=f.user_id
JOIN ticketing.events e ON e.id=f.event_id
WHERE u.email='fan5@example.test' ORDER BY f.created_at DESC;
