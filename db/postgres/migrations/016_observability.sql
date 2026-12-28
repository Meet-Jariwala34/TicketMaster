-- One row per worker group. A recent success means at least one loop ran.
CREATE TABLE worker_heartbeats (
  service text PRIMARY KEY CHECK (service IN ('payments','search')),
  succeeded_at timestamptz NOT NULL
);
ALTER TABLE worker_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE worker_heartbeats FORCE ROW LEVEL SECURITY;
CREATE POLICY maintenance ON worker_heartbeats TO CURRENT_USER USING (true) WITH CHECK (true);

CREATE FUNCTION payment_heartbeat() RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,ticketing,pg_temp AS $$
  INSERT INTO worker_heartbeats VALUES ('payments',clock_timestamp())
  ON CONFLICT(service) DO UPDATE SET succeeded_at=clock_timestamp()
$$;
CREATE FUNCTION search_heartbeat() RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,ticketing,pg_temp AS $$
  INSERT INTO worker_heartbeats VALUES ('search',clock_timestamp())
  ON CONFLICT(service) DO UPDATE SET succeeded_at=clock_timestamp()
$$;

CREATE INDEX open_reviews ON outbox(created_at)
  WHERE destination='operations' AND kind='payment.review' AND completed_at IS NULL;
CREATE INDEX pending_refund_age ON refunds(created_at) WHERE status='pending';
CREATE INDEX pending_search_age ON outbox(created_at)
  WHERE destination='search' AND completed_at IS NULL AND dead_at IS NULL;

-- Restricted service aggregate for scraping. Return no payloads, IDs or credentials.
CREATE FUNCTION service_health() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT jsonb_build_object(
    'workers',coalesce((SELECT jsonb_object_agg(service,
        greatest(0,floor(extract(epoch FROM now()-succeeded_at)))) FROM worker_heartbeats),'{}'),
    'queues',jsonb_build_object(
      'payments',(SELECT jsonb_build_object('pending',count(*),'age',coalesce(floor(extract(epoch FROM now()-min(received_at))),0))
        FROM payment_inbox WHERE processed_at IS NULL),
      'refunds',(SELECT jsonb_build_object('pending',count(*),'age',coalesce(floor(extract(epoch FROM now()-min(created_at))),0))
        FROM refunds WHERE status='pending'),
      'search',(SELECT jsonb_build_object('pending',count(*),'age',coalesce(floor(extract(epoch FROM now()-min(created_at))),0))
        FROM outbox WHERE destination='search' AND completed_at IS NULL AND dead_at IS NULL)),
    'reviews',(SELECT count(*) FROM outbox WHERE destination='operations' AND kind='payment.review' AND completed_at IS NULL),
    'deadLetters',(SELECT count(*) FROM outbox WHERE dead_at IS NOT NULL AND completed_at IS NULL)
  )
$$;

CREATE FUNCTION admin_health(access_key bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM sessions s JOIN users u ON u.id=s.user_id
    JOIN user_roles r ON r.user_id=u.id AND r.role='admin'
    WHERE u.id=actor_id() AND u.status='active' AND s.token_digest=access_key AND s.revoked_at IS NULL
      AND least(s.access_until,s.expires_at)>clock_timestamp() AND s.admin_until>clock_timestamp()) THEN
    RAISE EXCEPTION 'STEP_UP_REQUIRED' USING ERRCODE='TM403';
  END IF;
  RETURN service_health();
END $$;

-- Context stays outside the normalized evidence used to deduplicate webhook retries.
ALTER TABLE payment_inbox ADD COLUMN trace_parent text CHECK
  (trace_parent ~ '^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$');
CREATE FUNCTION record_traced_event(gateway text,proof jsonb,parent text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  IF NOT accept_payment_event(gateway,proof) THEN RETURN false; END IF;
  IF parent IS NOT NULL THEN
    UPDATE payment_inbox SET trace_parent=parent WHERE provider=gateway AND provider_event_id=proof->>'id';
  END IF;
  RETURN true;
END $$;
CREATE FUNCTION claim_traced_event(gateway text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT jsonb_build_object('id',provider_event_id,'parent',trace_parent) FROM payment_inbox
    WHERE processed_at IS NULL AND provider=gateway
    ORDER BY received_at,provider_event_id LIMIT 1 FOR UPDATE SKIP LOCKED
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
