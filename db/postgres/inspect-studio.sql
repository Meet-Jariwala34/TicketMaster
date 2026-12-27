-- Local ticketing_dev owner connection only. Substitute your host email below.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog,ticketing,pg_temp;
SET LOCAL TIME ZONE 'UTC';
SELECT set_config('ticketing.actor_id',coalesce((
  SELECT id::text FROM users WHERE lower(email)='organizer85@example.test'
),''),true);

SELECT h.id,h.name,h.status,m.role
FROM host_members m JOIN hosts h ON h.id=m.host_id
WHERE m.user_id=actor_id();

SELECT e.id AS event_id,e.title,e.status,p.id AS performance_id,p.starts_at,
  v.time_zone,p.starts_at AT TIME ZONE v.time_zone AS local_time,room.name AS hall
FROM host_members m JOIN events e ON e.host_id=m.host_id
LEFT JOIN performances p ON p.event_id=e.id AND p.status<>'cancelled'
LEFT JOIN seat_maps plan ON plan.id=p.map_id LEFT JOIN halls room ON room.id=plan.hall_id
LEFT JOIN venues v ON v.id=room.venue_id
WHERE m.user_id=actor_id() ORDER BY p.starts_at LIMIT 50;

-- One inventory row per seat for each show. An expired hold no longer counts.
SELECT p.id AS performance_id,count(*) AS capacity,count(s.order_id) AS sold,
  count(*) FILTER (WHERE h.status='active' AND h.expires_at>now()) AS held,
  round(100.0*count(s.order_id)/count(*),1) AS sold_pct
FROM host_members m JOIN events e ON m.host_id=e.host_id
JOIN performances p ON p.event_id=e.id AND p.status<>'cancelled'
JOIN performance_seats s ON s.performance_id=p.id LEFT JOIN holds h ON h.id=s.hold_id
WHERE m.user_id=actor_id() GROUP BY p.id ORDER BY p.id LIMIT 50;

-- Separate query so a multi-seat order contributes just one charge.
SELECT p.id AS performance_id,l.currency,
  sum(CASE WHEN l.kind='sale' THEN l.amount_minor ELSE 0 END) AS sales_minor,
  sum(CASE WHEN l.kind='refund' THEN l.amount_minor ELSE 0 END) AS refunds_minor,
  sum(l.amount_minor) AS net_minor
FROM host_members m JOIN events e ON m.host_id=e.host_id
JOIN performances p ON p.event_id=e.id JOIN orders o ON o.performance_id=p.id
JOIN payment_attempts a ON a.order_id=o.id
JOIN ledger_entries l ON l.attempt_id=a.id AND l.host_id=m.host_id
WHERE m.user_id=actor_id() AND m.role IN ('owner','finance')
  AND l.kind IN ('sale','refund','chargeback')
GROUP BY p.id,l.currency ORDER BY p.id LIMIT 50;
COMMIT;
