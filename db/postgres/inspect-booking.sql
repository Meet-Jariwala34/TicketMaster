-- Connect to ticketing_dev in VS Code as the local development owner.
-- Run one SELECT at a time. Replace buyer6@example.test if you changed the email.

-- 1. Compare the same physical seats at both Echo Harbor showtimes.
-- At request 17 only the first show should have unavailable seats.
SELECT p.starts_at AT TIME ZONE 'Asia/Kolkata' AS show_time_ist,
       p.id AS performance_id, v.section, v.row_label || v.seat_label AS seat,
       v.currency, v.price_minor, p.price_version, v.available
FROM ticketing.public_inventory v
JOIN ticketing.performances p ON p.id=v.performance_id
WHERE p.event_id='00000000-0000-4000-8000-000000000060'
  AND (v.row_label,v.seat_label) IN (('A','2'),('E','1'))
ORDER BY show_time_ist, seat;

-- 2. Check the original quote and compare stored status to the deadline.
-- After 12 expect one hold with two items and 105000 paise.
SELECT h.id AS hold_id, h.status AS stored_status, h.created_at, h.expires_at,
       h.status='active' AND h.expires_at>statement_timestamp() AS live,
       string_agg(s.row_label || s.seat_label, ', ' ORDER BY s.row_label,s.seat_label) AS seats,
       h.currency, sum(i.line_total_minor) AS total_minor
FROM ticketing.holds h JOIN ticketing.users u ON u.id=h.buyer_id
JOIN ticketing.hold_items i ON i.hold_id=h.id JOIN ticketing.seats s ON s.id=i.seat_id
WHERE u.email='buyer6@example.test'
GROUP BY h.id ORDER BY h.created_at DESC;

-- 3. After 20 expect one pending order. After 23 it is cancelled. No ticket is issued.
SELECT o.id AS order_id, o.hold_id, o.status, o.total_minor, o.currency,
       (SELECT count(*) FROM ticketing.order_items i WHERE i.order_id=o.id) AS item_count,
       (SELECT count(*) FROM ticketing.tickets t WHERE t.order_id=o.id) AS tickets
FROM ticketing.orders o JOIN ticketing.users u ON u.id=o.buyer_id
WHERE u.email='buyer6@example.test' ORDER BY o.created_at DESC;

-- 4. One stored result per successful operation on a fresh run, even after retries.
SELECT k.operation, k.response_code, k.response_body->>'id' AS result_id, k.expires_at
FROM ticketing.request_keys k JOIN ticketing.users u ON u.id=k.buyer_id
WHERE u.email='buyer6@example.test' AND k.operation IN ('reserve','checkout')
ORDER BY k.created_at DESC;

-- 5. Expect zero rows. Check for duplicate live claims or an incorrect owner.
SELECT i.performance_id, i.seat_id, count(*) AS live_claims
FROM ticketing.hold_items i JOIN ticketing.holds h ON h.id=i.hold_id
LEFT JOIN ticketing.performance_seats p ON p.performance_id=i.performance_id AND p.seat_id=i.seat_id
WHERE h.status='active' AND h.expires_at>statement_timestamp()
GROUP BY i.performance_id,i.seat_id
HAVING count(*)>1 OR bool_or(p.hold_id IS DISTINCT FROM h.id OR p.order_id IS NOT NULL);

-- 6. Availability changes are recorded in the transaction that changed the seats.
SELECT b.kind, b.created_at, b.payload->>'performanceId' AS performance_id,
       jsonb_array_length(b.payload->'seatIds') AS seats
FROM ticketing.outbox b JOIN ticketing.performances p ON p.id::text=b.payload->>'performanceId'
WHERE b.destination='availability' AND p.event_id='00000000-0000-4000-8000-000000000060'
ORDER BY b.created_at DESC LIMIT 20;
