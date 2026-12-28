-- Local owner connection only. Aggregate counts and grants, never webhook payloads.
BEGIN READ ONLY;
SELECT jsonb_pretty(ticketing.service_health()) AS operational_snapshot;
SELECT service,succeeded_at,now()-succeeded_at AS elapsed
FROM ticketing.worker_heartbeats ORDER BY service;
SELECT provider,count(*) AS receipts,count(trace_parent) AS linked_traces,
       count(*) FILTER (WHERE processed_at IS NULL) AS waiting
FROM ticketing.payment_inbox GROUP BY provider;
SELECT has_table_privilege('ticketing_api','ticketing.worker_heartbeats','UPDATE') AS forge_heartbeat,
       has_table_privilege('ticketing_api','ticketing.payment_inbox','SELECT') AS read_inbox,
       has_function_privilege('ticketing_api','ticketing.payment_heartbeat()','EXECUTE') AS run_worker,
       has_function_privilege('ticketing_api','ticketing.admin_health(bytea)','EXECUTE') AS checked_health;
COMMIT;
