GRANT USAGE ON SCHEMA ticketing TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.discovery_rows(uuid[]),
  ticketing.claim_search_jobs(int), ticketing.finish_search_jobs(bigint[],uuid[],boolean),
  ticketing.search_batch(uuid) TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.search_heartbeat() TO :runtime;
