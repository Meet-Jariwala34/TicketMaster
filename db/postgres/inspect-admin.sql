-- Local owner connection only. All queries are read-only.
-- No credentials, codes, session keys or webhook data are selected.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog, ticketing, pg_temp;
SET LOCAL TIME ZONE 'UTC';

SELECT u.id, u.email, u.status, r.role, EXISTS (
    SELECT FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL
      AND s.admin_until > now() AND s.access_until > now()
  ) AS verified_session
FROM users u JOIN user_roles r ON r.user_id = u.id
WHERE r.role IN ('admin', 'support', 'finance')
ORDER BY u.email, r.role LIMIT 30;

-- Copy the host ID from Thunder request 19. Each run creates its own organization.
SELECT h.id AS host_id, h.name, h.status, u.email AS owner_email,
       e.id AS event_id, e.title, e.version, e.status AS event_status
FROM hosts h JOIN host_members m ON m.host_id=h.id AND m.role='owner'
JOIN users u ON u.id=m.user_id LEFT JOIN events e ON e.host_id=h.id
WHERE h.name='Weekend Productions'
ORDER BY h.created_at DESC LIMIT 20;

-- For the new host after request 32, expect 2 entries, fees 12500, costs -5000,
-- recorded_profit 7500, net_sales 0. Do not sum different currencies.
SELECT host_id, currency, created_at::date AS utc_day, count(*) AS entries,
  sum(CASE WHEN kind='fee' THEN amount_minor ELSE 0 END) AS fees,
  sum(CASE WHEN kind='cost' THEN amount_minor ELSE 0 END) AS costs,
  sum(CASE WHEN kind IN ('fee','cost','adjustment') THEN amount_minor ELSE 0 END) AS recorded_profit,
  sum(CASE WHEN kind IN ('sale','refund','chargeback') THEN amount_minor ELSE 0 END) AS net_sales
FROM ledger_entries
WHERE created_at >= current_date - 30
GROUP BY host_id, currency, created_at::date
ORDER BY utc_day DESC, host_id, currency LIMIT 100;

SELECT id, action, actor_id, target_id, reason, outcome, created_at
FROM audit_log ORDER BY id DESC LIMIT 25;
SELECT t.title, t.status, u.display_name AS assigned_to, t.due_at
FROM admin_tasks t LEFT JOIN users u ON t.assignee_id=u.id
WHERE t.title='Review venue documents' LIMIT 10;
SELECT o.code, e.title, o.discount_bps, o.starts_at, o.ends_at
FROM offers o LEFT JOIN events e ON e.id=o.event_id
ORDER BY o.starts_at DESC LIMIT 10;

-- Expected false, false, false, true for the standard Compose role.
SELECT has_table_privilege('ticketing_api','ticketing.ledger_entries','SELECT') AS raw_ledger,
       has_table_privilege('ticketing_api','ticketing.audit_log','UPDATE') AS edit_audit,
       has_function_privilege('ticketing_api','ticketing.admin_verify_host(uuid,text)','EXECUTE') AS old_bypass,
       has_function_privilege('ticketing_api','ticketing.staff_request(bytea,text,jsonb)','EXECUTE') AS guarded_entry;
COMMIT;
