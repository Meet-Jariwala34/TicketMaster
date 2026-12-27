CREATE FUNCTION new_event(org uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE eid uuid;
BEGIN
  PERFORM require_host(org,'edit');
  INSERT INTO events(host_id,title,category,description,poster_asset_id,metadata)
    VALUES(org,data->>'title',data->>'category',coalesce(data->>'description',''),
           data->>'posterAssetId',coalesce(data->'metadata','{}')) RETURNING id INTO eid;
  RETURN jsonb_build_object('id',eid,'hostId',org,'status','draft','version',1);
END $$;

-- Serialize every draft command on the event before locking any venue or hall.
CREATE FUNCTION lock_draft(eid uuid, expected bigint, permission text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE draft events;
BEGIN
  SELECT * INTO draft FROM events WHERE id=eid FOR UPDATE;
  PERFORM require_host(draft.host_id,permission);
  IF draft.status<>'draft' THEN RAISE EXCEPTION 'EVENT_NOT_DRAFT' USING ERRCODE='TM409'; END IF;
  IF draft.version IS DISTINCT FROM expected THEN RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE='TM409'; END IF;
  RETURN draft.host_id;
END $$;

-- Also version existing RLS-protected draft updates from Phase 2.
CREATE FUNCTION bump_event_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version=OLD.version+1;
  RETURN NEW;
END $$;
CREATE TRIGGER event_version BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION bump_event_version();

CREATE FUNCTION edit_event(eid uuid, expected bigint, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM lock_draft(eid,expected,'edit');
  UPDATE events SET title=coalesce(data->>'title',title), category=coalesce(data->>'category',category),
    description=coalesce(data->>'description',description), metadata=coalesce(data->'metadata',metadata),
    poster_asset_id=CASE WHEN data ? 'posterAssetId' THEN data->>'posterAssetId' ELSE poster_asset_id END
    WHERE id=eid;
  RETURN jsonb_build_object('id',eid,'status','draft','version',expected+1);
END $$;

CREATE FUNCTION schedule_performance(eid uuid, expected bigint, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE
  org uuid; room uuid; pid uuid; plan uuid := (data->>'mapId')::uuid;
  start_time timestamptz := (data->>'startsAt')::timestamptz;
  end_time timestamptz := (data->>'endsAt')::timestamptz;
  opens timestamptz := (data->>'salesOpenAt')::timestamptz;
  closes timestamptz := (data->>'salesCloseAt')::timestamptz;
  total int;
BEGIN
  org := lock_draft(eid,expected,'edit');
  -- A hall can have multiple plan versions. Serialize by physical hall,
  -- then check conflicts in a fresh READ COMMITTED statement after the wait.
  SELECT h.id INTO room FROM halls h JOIN seat_maps m ON m.hall_id=h.id JOIN venues v ON v.id=h.venue_id
    WHERE m.id=plan AND v.host_id=org FOR SHARE OF v FOR UPDATE OF h;
  IF NOT FOUND THEN RAISE EXCEPTION 'MAP_NOT_FOUND' USING ERRCODE='TM404'; END IF;
  IF closes<=clock_timestamp() OR opens>=closes OR closes>start_time OR start_time>=end_time THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE' USING ERRCODE='TM400';
  END IF;
  IF EXISTS (SELECT FROM performances p JOIN seat_maps m ON m.id=p.map_id
    WHERE m.hall_id=room AND p.status<>'cancelled'
      AND p.starts_at<end_time AND p.ends_at>start_time) THEN
    RAISE EXCEPTION 'HALL_OCCUPIED' USING ERRCODE='TM409';
  END IF;
  IF (SELECT count(*) FROM performances WHERE event_id=eid AND status='draft')>=50 THEN
    RAISE EXCEPTION 'PERFORMANCE_LIMIT' USING ERRCODE='TM409';
  END IF;
  INSERT INTO performances(event_id,map_id,starts_at,ends_at,sales_open_at,sales_close_at,currency)
    VALUES(eid,plan,start_time,end_time,opens,closes,data->>'currency') RETURNING id INTO pid;
  INSERT INTO price_tiers(performance_id,name,price_minor)
    SELECT pid,section,"priceMinor" FROM jsonb_to_recordset(data->'tiers') AS t(section text,"priceMinor" bigint);
  INSERT INTO performance_seats(performance_id,seat_id,map_id,tier_id)
    SELECT pid,s.id,plan,t.id FROM seats s JOIN price_tiers t ON t.name=s.section AND t.performance_id=pid
    WHERE s.map_id=plan;
  GET DIAGNOSTICS total = ROW_COUNT;
  IF total=0 OR total<>(SELECT count(*) FROM seats WHERE map_id=plan)
     OR jsonb_array_length(data->'tiers')<>(SELECT count(DISTINCT section) FROM seats WHERE map_id=plan) THEN
    RAISE EXCEPTION 'SECTION_PRICES_REQUIRED' USING ERRCODE='TM400';
  END IF;
  UPDATE events SET version=version+1 WHERE id=eid;
  RETURN jsonb_build_object('id',pid,'eventId',eid,'seatCount',total,'status','draft','version',expected+1);
END $$;

CREATE FUNCTION remove_performance(eid uuid, expected bigint, pid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM lock_draft(eid,expected,'edit');
  UPDATE performances SET status='cancelled' WHERE id=pid AND event_id=eid AND status='draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  UPDATE events SET version=version+1 WHERE id=eid;
  RETURN jsonb_build_object('id',pid,'eventId',eid,'status','cancelled','version',expected+1);
END $$;

CREATE FUNCTION archive_draft(eid uuid, expected bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM lock_draft(eid,expected,'owner');
  UPDATE performances SET status='cancelled' WHERE event_id=eid AND status='draft';
  UPDATE events SET status='archived' WHERE id=eid;
  RETURN jsonb_build_object('id',eid,'status','archived','version',expected+1);
END $$;

CREATE FUNCTION publish_event(eid uuid, expected bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE org uuid; total int; result jsonb;
BEGIN
  org := lock_draft(eid,expected,'owner');
  IF (SELECT status FROM hosts WHERE id=org)<>'verified' THEN
    RAISE EXCEPTION 'HOST_NOT_VERIFIED' USING ERRCODE='TM403';
  END IF;
  IF NOT EXISTS (SELECT FROM performances WHERE event_id=eid AND status='draft') THEN
    RAISE EXCEPTION 'NO_PERFORMANCES' USING ERRCODE='TM409';
  END IF;
  IF EXISTS (
    SELECT FROM performances p JOIN seat_maps m ON m.id=p.map_id
    JOIN halls h ON h.id=m.hall_id JOIN venues v ON v.id=h.venue_id
    WHERE p.event_id=eid AND p.status='draft' AND (
      v.host_id IS DISTINCT FROM org OR p.sales_close_at<=clock_timestamp()
      OR p.starts_at<=clock_timestamp() OR NOT EXISTS (SELECT FROM seats WHERE map_id=p.map_id)
      OR EXISTS (
        SELECT FROM seats s
        LEFT JOIN performance_seats ps ON ps.performance_id=p.id AND ps.seat_id=s.id
        LEFT JOIN price_tiers t ON t.performance_id=p.id AND t.id=ps.tier_id
        WHERE s.map_id=p.map_id AND (ps.state IS DISTINCT FROM 'available' OR t.name IS DISTINCT FROM s.section)
      )
    )
  ) THEN RAISE EXCEPTION 'INCOMPLETE_PERFORMANCE' USING ERRCODE='TM409'; END IF;
  UPDATE performances SET status='on_sale' WHERE event_id=eid AND status='draft';
  GET DIAGNOSTICS total = ROW_COUNT;
  UPDATE events SET status='published' WHERE id=eid;
  result := jsonb_build_object('id',eid,'hostId',org,'status','published','version',expected+1,'performanceCount',total);
  INSERT INTO outbox(destination,effect_key,kind,payload)
    SELECT dest,'publish:'||eid||':'||(expected+1),'event.published',result
    FROM unnest(ARRAY['search','event_pages']) dest;
  INSERT INTO audit_log(actor_id,action,target_type,target_id,reason,outcome)
    VALUES(actor_id(),'event.publish','event',eid,'Host publication','published');
  RETURN result;
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
