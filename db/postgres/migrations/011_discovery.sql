-- No customer identity, inventory ownership or draft fields leave this projection.
CREATE INDEX recent_favorites ON favorites(event_id,created_at DESC);
CREATE INDEX upcoming_public_shows ON performances(starts_at,event_id) WHERE status IN ('on_sale','paused');

CREATE FUNCTION discovery_rows(ids uuid[]) RETURNS TABLE (
  event_id uuid, title text, category text, host_id uuid, host_name text, performers text[],
  poster_asset_id text, trend int, performance_id uuid, city text, venue text,
  starts_at timestamptz, sales_close_at timestamptz, time_zone text, local_day date, currency text, prices bigint[]
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT e.id,e.title,e.category,h.id,h.name,
    ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.metadata->'performers')='array'
          THEN e.metadata->'performers' ELSE '[]'::jsonb END)), e.poster_asset_id,
    (SELECT count(*)::int FROM favorites f WHERE f.event_id=e.id AND f.created_at>=now()-interval '7 days'),
    p.id,p.city,p.venue,p.starts_at,p.sales_close_at,p.time_zone,(p.starts_at AT TIME ZONE p.time_zone)::date,p.currency,
    ARRAY(SELECT DISTINCT pt.price_minor FROM price_tiers pt WHERE pt.performance_id=p.id ORDER BY 1)
  FROM public_performances p JOIN events e ON p.event_id=e.id JOIN hosts h ON e.host_id=h.id
  WHERE (ids IS NULL OR e.id=ANY(ids)) AND p.starts_at>statement_timestamp()
    AND p.status='on_sale' AND p.sales_close_at>statement_timestamp()
    AND EXISTS(SELECT FROM price_tiers WHERE performance_id=p.id)
$$;

-- Record visibility changes and engagement in the same commit as the write.
-- The initial draft -> published transition already enqueues event.published.
CREATE FUNCTION queue_discovery_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE eid uuid;
BEGIN
  IF TG_TABLE_NAME='hosts' THEN
    INSERT INTO outbox(destination,effect_key,kind,payload)
      SELECT 'search',gen_random_uuid()::text,'event.changed',jsonb_build_object('id',id)
      FROM events WHERE host_id=NEW.id AND status='published';
    RETURN NULL;
  ELSIF TG_TABLE_NAME='events' THEN
    eid := NEW.id;
  ELSE
    eid := coalesce(NEW.event_id, OLD.event_id);
    IF NOT EXISTS (SELECT FROM events WHERE id=eid AND status='published') THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO outbox(destination,effect_key,kind,payload)
    VALUES('search',gen_random_uuid()::text,'event.changed',jsonb_build_object('id',eid));
  RETURN NULL;
END $$;
CREATE TRIGGER search_host AFTER UPDATE OF status,name ON hosts FOR EACH ROW
  EXECUTE FUNCTION queue_discovery_change();
CREATE TRIGGER search_event AFTER UPDATE ON events FOR EACH ROW WHEN (OLD.status='published')
  EXECUTE FUNCTION queue_discovery_change();
CREATE TRIGGER search_performance AFTER UPDATE ON performances FOR EACH ROW WHEN (OLD.status<>'draft')
  EXECUTE FUNCTION queue_discovery_change();
CREATE TRIGGER search_favorite AFTER INSERT OR DELETE ON favorites FOR EACH ROW
  EXECUTE FUNCTION queue_discovery_change();

-- The worker gets these commands only. Claiming and completing a job are separate
-- short transactions. A crashed worker's lease is reclaimable after 60 seconds.
CREATE SEQUENCE projection_version;
CREATE FUNCTION claim_search_jobs(batch_size int) RETURNS TABLE (
  job bigint, token uuid, event_id uuid, revision bigint
) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  WITH picked AS (
    SELECT id FROM outbox WHERE destination='search' AND kind IN ('event.published','event.changed')
      AND completed_at IS NULL AND dead_at IS NULL AND available_at<=now()
      AND (leased_until IS NULL OR leased_until<now())
    ORDER BY available_at,id LIMIT greatest(1,least(batch_size,100)) FOR UPDATE SKIP LOCKED
  )
  UPDATE outbox o SET lease_token=gen_random_uuid(), leased_until=now()+interval '60 seconds',
    attempts=attempts+1 FROM picked WHERE o.id=picked.id
  RETURNING o.id,o.lease_token,(o.payload->>'id')::uuid,nextval('projection_version')
$$;

CREATE FUNCTION finish_search_jobs(jobs bigint[], tokens uuid[], success boolean) RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  WITH done AS (
    UPDATE outbox o SET lease_token=NULL,leased_until=NULL,
      completed_at=CASE WHEN success THEN now() END,
      last_error=CASE WHEN NOT success THEN 'SEARCH_INDEX_FAILED' END,
      dead_at=CASE WHEN NOT success AND attempts>=6 THEN now() END,
      available_at=now()+make_interval(secs=>power(2,least(attempts,6)))
    FROM unnest(jobs,tokens) AS j(id,token)
    WHERE o.destination='search' AND o.id=j.id AND o.lease_token=j.token AND o.leased_until>now()
    RETURNING o.id
  ) SELECT count(*)::int FROM done
$$;

-- Reconciliation includes previously hidden events to replace stale documents
-- with tombstones. Read the current projection *after* obtaining each revision.
CREATE FUNCTION search_batch(after_id uuid) RETURNS TABLE(event_id uuid,revision bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT id,nextval('projection_version') FROM events
  WHERE (after_id IS NULL OR id>after_id) AND status<>'draft' ORDER BY id LIMIT 100
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
