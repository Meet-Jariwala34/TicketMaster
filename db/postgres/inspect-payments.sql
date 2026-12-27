-- Read-only checks for ticketing_dev. Select and run one statement at a time.
-- Change buyer7@example.test if you used a different local test account.

-- 1. Compare the pending, confirmed and cancelled orders with their holds.
SELECT o.id AS order_id, h.status AS hold_status, o.status AS order_status,
       o.total_minor, o.currency,
       (SELECT count(*) FROM ticketing.order_items i WHERE i.order_id=o.id) AS seats,
       (SELECT count(*) FROM ticketing.tickets t WHERE t.order_id=o.id) AS tickets
FROM ticketing.orders o JOIN ticketing.users u ON u.id=o.buyer_id
JOIN ticketing.holds h ON h.id=o.hold_id
WHERE u.email='buyer7@example.test' ORDER BY o.created_at;

-- 2. One failed attempt, one capture and one refunded late capture on a fresh run.
SELECT a.order_id, a.id AS attempt_id, a.provider, a.status, a.amount_minor, a.currency,
       r.status AS refund_status, r.reason
FROM ticketing.payment_attempts a JOIN ticketing.orders o ON o.id=a.order_id
JOIN ticketing.users u ON u.id=o.buyer_id
LEFT JOIN ticketing.refunds r ON r.attempt_id=a.id
WHERE u.email='buyer7@example.test' ORDER BY a.created_at;

-- 3. The unsigned request leaves no event. Replaying the same event adds no row.
-- The late event records refund_pending. Query 2 shows the current refund state.
SELECT i.provider,i.event_kind,i.result,i.received_at,i.processed_at
FROM ticketing.payment_inbox i JOIN ticketing.orders o ON o.id::text=i.payload->>'orderId'
JOIN ticketing.users u ON u.id=o.buyer_id
WHERE u.email='buyer7@example.test' ORDER BY i.received_at;

-- 4. Verify ticket to seat mapping. Never select a QR credential or digest.
SELECT t.id AS ticket_id,t.order_id,s.section,s.row_label || s.seat_label AS seat,
       t.status,p.state AS inventory_state,p.order_id=t.order_id AS same_order
FROM ticketing.tickets t JOIN ticketing.orders o ON o.id=t.order_id
JOIN ticketing.users u ON u.id=o.buyer_id
JOIN ticketing.performance_seats p ON p.performance_id=t.performance_id AND p.seat_id=t.seat_id
JOIN ticketing.seats s ON s.id=t.seat_id
WHERE u.email='buyer7@example.test' ORDER BY s.section,s.row_label,s.seat_label;

-- 5. A compensated test charge nets to zero. Values are in minor units.
SELECT a.order_id, l.currency, count(*) AS entries, sum(l.amount_minor) AS net_minor
FROM ticketing.ledger_entries l JOIN ticketing.payment_attempts a ON a.id=l.attempt_id
JOIN ticketing.orders o ON o.id=a.order_id JOIN ticketing.users u ON u.id=o.buyer_id
WHERE u.email='buyer7@example.test' GROUP BY a.order_id,l.currency ORDER BY net_minor DESC;

-- 6. Expect zero duplicate live tickets for any seat across all orders.
SELECT performance_id,seat_id,count(*) AS live_tickets FROM ticketing.tickets
WHERE status IN ('valid','used') GROUP BY performance_id,seat_id HAVING count(*)>1;

-- 7. Review unmatched proofs or unresolved provider operations without displaying their payloads.
SELECT id,kind,created_at FROM ticketing.outbox
WHERE destination='operations' AND kind='payment.review' AND completed_at IS NULL ORDER BY id;
