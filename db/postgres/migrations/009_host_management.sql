-- Existing venues can remain unassigned until an operator verifies ownership.
-- All new venues created by the API belong to exactly one host.
ALTER TABLE venues ADD COLUMN host_id uuid REFERENCES hosts;
CREATE INDEX venues_host_list ON venues(host_id,id);
CREATE INDEX events_host_list ON events(host_id,id);

-- Management reads use the actor's own host_members rows under RLS.
CREATE POLICY member_venues ON venues FOR SELECT
  USING (host_id IN (SELECT host_id FROM host_members));
CREATE POLICY member_halls ON halls FOR SELECT
  USING (venue_id IN (SELECT id FROM venues));
CREATE POLICY member_maps ON seat_maps FOR SELECT
  USING (hall_id IN (SELECT id FROM halls));
CREATE POLICY member_seats ON seats FOR SELECT
  USING (map_id IN (SELECT id FROM seat_maps));
CREATE POLICY member_performances ON performances FOR SELECT
  USING (event_id IN (SELECT id FROM events WHERE host_id IN (SELECT host_id FROM host_members)));
CREATE POLICY visible_tiers ON price_tiers FOR SELECT
  USING (performance_id IN (SELECT id FROM performances)
      OR performance_id IN (SELECT id FROM public_performances));

-- Keep the original restricted draft UPDATE grant subject to account and host status.
CREATE POLICY active_draft_editor ON events AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (SELECT FROM users WHERE id=actor_id() AND status='active')
      AND host_id IN (SELECT id FROM hosts WHERE status<>'suspended'));

-- Only trusted server code sets ticketing.actor_id, on one transaction-local client.
-- This helper locks the membership until the protected operation commits.
CREATE FUNCTION require_host(org uuid, permission text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE member_role text; host_status text;
BEGIN
  SELECT m.role,h.status INTO member_role,host_status
  FROM host_members m JOIN hosts h ON h.id=m.host_id JOIN users u ON u.id=m.user_id
  WHERE h.id=org AND m.user_id=actor_id() AND u.status='active'
  FOR SHARE OF m,h;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  IF host_status='suspended' OR (permission='owner' AND member_role<>'owner')
     OR (permission='edit' AND member_role NOT IN ('owner','editor')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  RETURN host_status;
END $$;

CREATE FUNCTION create_host(data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE org hosts;
BEGIN
  IF NOT EXISTS (SELECT FROM users WHERE id=actor_id() AND status='active') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  INSERT INTO hosts(name,kind,bio) VALUES(data->>'name',data->>'kind',data->>'bio') RETURNING * INTO org;
  INSERT INTO host_members(host_id,user_id,role) VALUES(org.id,actor_id(),'owner');
  RETURN jsonb_build_object('id',org.id,'name',org.name,'kind',org.kind,'status',org.status,'role','owner');
END $$;

CREATE FUNCTION update_host(org uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE profile hosts;
BEGIN
  PERFORM 1 FROM hosts WHERE id=org FOR UPDATE;
  PERFORM require_host(org,'owner');
  UPDATE hosts SET bio=coalesce(data->>'bio',bio),
    logo_asset_id=CASE WHEN data ? 'logoAssetId' THEN data->>'logoAssetId' ELSE logo_asset_id END
    WHERE id=org RETURNING * INTO profile;
  RETURN jsonb_build_object('id',org,'bio',profile.bio,'logoAssetId',profile.logo_asset_id);
END $$;

-- Only the migration owner can call the review primitive directly (local demo).
CREATE FUNCTION approve_host(org uuid, reviewer uuid, explanation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  UPDATE hosts SET status='verified' WHERE id=org AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'HOST_NOT_PENDING' USING ERRCODE='TM409'; END IF;
  INSERT INTO audit_log(actor_id,action,target_type,target_id,reason,outcome)
    VALUES(reviewer,'host.verify','host',org,explanation,'verified');
  RETURN jsonb_build_object('id',org,'status','verified');
END $$;

CREATE FUNCTION admin_verify_host(org uuid, explanation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM 1 FROM hosts WHERE id=org FOR UPDATE;
  IF NOT EXISTS (SELECT FROM user_roles r JOIN users u ON r.user_id=u.id
        WHERE u.id=actor_id() AND u.status='active' AND r.role='admin')
     OR EXISTS (SELECT FROM host_members WHERE host_id=org AND user_id=actor_id()) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  RETURN approve_host(org,actor_id(),explanation);
END $$;

CREATE FUNCTION manage_member(org uuid, person uuid, new_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM require_host(org,'owner');
  IF new_role NOT IN ('editor','viewer','finance') OR
     EXISTS (SELECT FROM host_members WHERE host_id=org AND user_id=person AND role='owner') THEN
    RAISE EXCEPTION 'OWNER_PROTECTED' USING ERRCODE='TM403';
  END IF;
  IF new_role IS NULL THEN
    DELETE FROM host_members WHERE host_id=org AND user_id=person AND role<>'owner';
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  ELSE
    IF NOT EXISTS (SELECT FROM users WHERE id=person AND status='active') THEN
      RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404';
    END IF;
    INSERT INTO host_members(host_id,user_id,role) VALUES(org,person,new_role)
      ON CONFLICT(host_id,user_id) DO UPDATE SET role=excluded.role WHERE host_members.role<>'owner';
  END IF;
  INSERT INTO audit_log(actor_id,action,target_type,target_id,reason,outcome)
    VALUES(actor_id(),'host.membership','host',org,person::text,coalesce(new_role,'removed'));
END $$;

CREATE FUNCTION list_members(org uuid, cursor_id uuid, page_size int)
RETURNS TABLE("userId" uuid, name text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM require_host(org,'owner');
  RETURN QUERY SELECT m.user_id,u.display_name,m.role FROM host_members m JOIN users u ON u.id=m.user_id
    WHERE m.host_id=org AND (cursor_id IS NULL OR m.user_id>cursor_id)
    ORDER BY m.user_id LIMIT least(page_size,101);
END $$;

-- Compact row definitions expand in a single set-based INSERT.
CREATE FUNCTION add_hall(place uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE room uuid; plan uuid; total int;
BEGIN
  PERFORM require_host((SELECT host_id FROM venues WHERE id=place),'edit');
  INSERT INTO halls(venue_id,name) VALUES(place,data->>'name') RETURNING id INTO room;
  INSERT INTO seat_maps(hall_id,version) VALUES(room,1) RETURNING id INTO plan;
  INSERT INTO seats(map_id,section,row_label,seat_label,accessible)
    SELECT plan,r.section,r.label,n::text,coalesce(n=ANY(r.accessible),false)
    FROM jsonb_to_recordset(data->'rows') AS r(section text,label text,count int,accessible int[])
    CROSS JOIN LATERAL generate_series(1,least(r.count,200)) n;
  GET DIAGNOSTICS total = ROW_COUNT;
  IF total NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'INVALID_CAPACITY' USING ERRCODE='TM400'; END IF;
  RETURN jsonb_build_object('hallId',room,'mapId',plan,'seatCount',total);
END $$;

CREATE FUNCTION create_venue(org uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE place uuid;
BEGIN
  PERFORM require_host(org,'edit');
  INSERT INTO venues(host_id,name,street_address,city,country_code,time_zone)
    VALUES(org,data->>'name',data->>'address',data->>'city',data->>'countryCode',data->>'timeZone')
    RETURNING id INTO place;
  RETURN jsonb_build_object('id',place,'hostId',org) || add_hall(place,data->'hall');
END $$;

CREATE FUNCTION edit_venue(place uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE org uuid;
BEGIN
  SELECT host_id INTO org FROM venues WHERE id=place FOR UPDATE;
  PERFORM require_host(org,'edit');
  IF EXISTS (SELECT FROM halls h JOIN seat_maps m ON m.hall_id=h.id JOIN performances p ON p.map_id=m.id
             WHERE h.venue_id=place AND p.status<>'cancelled') THEN
    RAISE EXCEPTION 'VENUE_IN_USE' USING ERRCODE='TM409';
  END IF;
  UPDATE venues SET name=coalesce(data->>'name',name), street_address=coalesce(data->>'address',street_address),
    city=coalesce(data->>'city',city),country_code=coalesce(data->>'countryCode',country_code),
    time_zone=coalesce(data->>'timeZone',time_zone) WHERE id=place;
  RETURN jsonb_build_object('id',place);
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
