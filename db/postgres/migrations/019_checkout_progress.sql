-- Preserve the simulator's submit/confirm distinction across tabs and reloads.
-- Only the buyer may see this attempt. No payment evidence or queue data leaves SQL.
CREATE FUNCTION checkout_progress(oid uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  WITH current_payment AS MATERIALIZED (SELECT payment_state(oid) AS info)
  SELECT info || jsonb_build_object(
    'submitted', EXISTS (
      SELECT FROM payment_inbox
      WHERE provider='local' AND provider_event_id='event_'||(info->>'id')
        AND payload->>'orderId'=oid::text AND payload->>'attemptId'=info->>'id'
    ),
    'workerRecent', EXISTS (
      SELECT FROM worker_heartbeats
      WHERE service='payments' AND succeeded_at>=statement_timestamp()-interval '30 seconds'
    )
  ) FROM current_payment WHERE info IS NOT NULL
$$;
REVOKE EXECUTE ON FUNCTION checkout_progress(uuid) FROM PUBLIC;
