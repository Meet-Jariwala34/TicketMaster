-- Run as the owner on the local development database. No ticket secrets are returned.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog,ticketing,pg_temp;
SET LOCAL TIME ZONE 'UTC';

SELECT e.title, e.host_id, p.id AS performance_id, p.status,
       p.starts_at - interval '2 hours' AS opens_at, p.starts_at, p.ends_at,
       count(o.id) AS issued,
       count(o.id) FILTER (WHERE t.status='used') AS admitted,
       count(o.id) FILTER (WHERE t.status='valid') AS remaining
FROM performances p JOIN events e ON e.id=p.event_id
LEFT JOIN tickets t ON t.performance_id=p.id AND t.status IN ('used','valid')
LEFT JOIN orders o ON o.id=t.order_id AND o.status='confirmed'
WHERE p.status<>'draft'
GROUP BY e.id,p.id
ORDER BY p.starts_at DESC;

SELECT e.title,t.performance_id,s.section,s.row_label,s.seat_label,
       t.used_at,a.actor_id AS checked_in_by
FROM audit_log a JOIN tickets t ON t.id=a.target_id
JOIN seats s ON s.id=t.seat_id
JOIN performances p ON p.id=t.performance_id JOIN events e ON e.id=p.event_id
WHERE a.target_type='ticket' AND a.action='ticket.admit'
ORDER BY a.created_at DESC LIMIT 25;

-- Expect zero rows. Each used ticket should have exactly one admission record.
SELECT t.id,t.performance_id,count(a.id) AS admission_records
FROM tickets t LEFT JOIN audit_log a
  ON a.target_id=t.id AND a.target_type='ticket' AND a.action='ticket.admit'
WHERE t.status='used'
GROUP BY t.id HAVING count(a.id)<>1;
COMMIT;
