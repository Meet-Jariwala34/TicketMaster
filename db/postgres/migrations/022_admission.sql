-- Gate staff inherit viewer access, with no editing or financial privileges.
ALTER TABLE host_members DROP CONSTRAINT host_members_role_check;
ALTER TABLE host_members ADD CONSTRAINT host_members_role_check
  CHECK (role IN ('owner','editor','finance','viewer','gate'));

CREATE OR REPLACE FUNCTION manage_member(org uuid, person uuid, new_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM require_host(org,'owner');
  IF new_role NOT IN ('editor','viewer','finance','gate') OR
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

CREATE INDEX admitted_recent ON tickets(performance_id,used_at DESC,id)
  WHERE status='used';

-- Never return buyer identifiers, payment details or token digests to a gate.
CREATE FUNCTION admission(org uuid, pid uuid, proof bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE show_info record; pass record; state text; checked timestamptz;
  total int; admitted int; recent jsonb;
BEGIN
  IF require_host(org,'read')<>'verified' OR NOT EXISTS (
    SELECT FROM host_members WHERE host_id=org AND user_id=actor_id() AND role IN ('owner','gate')
  ) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403'; END IF;

  SELECT e.id,e.title,e.status AS event_status,p.status,p.starts_at,p.ends_at,
         p.starts_at-interval '2 hours' AS opens,v.name AS venue,v.time_zone,h.name AS hall
    INTO show_info FROM performances p JOIN events e ON e.id=p.event_id
    JOIN seat_maps m ON m.id=p.map_id JOIN halls h ON h.id=m.hall_id JOIN venues v ON v.id=h.venue_id
    WHERE p.id=pid AND e.host_id=org AND e.status<>'draft' AND p.status<>'draft'
    FOR SHARE OF e,p;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  state:=CASE WHEN show_info.event_status<>'published' OR show_info.status<>'on_sale'
                 OR clock_timestamp()>=show_info.ends_at THEN 'closed'
              WHEN clock_timestamp()<show_info.opens THEN 'early' ELSE 'open' END;
  IF proof IS NULL THEN
    -- Use one statement snapshot for both the counters and the latest entries.
    SELECT count(*), count(*) FILTER (WHERE t.status='used'), (
      SELECT coalesce(jsonb_agg(r ORDER BY r."usedAt" DESC),'[]') FROM (
        SELECT s.section,s.row_label AS row,s.seat_label AS label,u.used_at AS "usedAt"
        FROM tickets u JOIN seats s ON s.id=u.seat_id JOIN orders c ON c.id=u.order_id
        WHERE u.performance_id=pid AND u.status='used' AND c.status='confirmed'
        ORDER BY u.used_at DESC,u.id LIMIT 5
      ) r
    ) INTO total,admitted,recent
      FROM tickets t JOIN orders o ON o.id=t.order_id
      WHERE t.performance_id=pid AND t.status IN ('valid','used') AND o.status='confirmed';
    RETURN jsonb_build_object('eventId',show_info.id,'title',show_info.title,'venue',show_info.venue,
      'hall',show_info.hall,'timeZone',show_info.time_zone,'startsAt',show_info.starts_at,
      'opensAt',show_info.opens,'endsAt',show_info.ends_at,'state',state,
      'total',total,'admitted',admitted,'recent',recent);
  END IF;

  IF state='early' THEN RAISE EXCEPTION 'ENTRY_TOO_EARLY' USING ERRCODE='TM409'; END IF;
  IF state='closed' THEN RAISE EXCEPTION 'ENTRY_CLOSED' USING ERRCODE='TM409'; END IF;
  -- A competing gate waits here and reads the committed status of the winner.
  SELECT t.id,t.status,s.section,s.row_label,s.seat_label INTO pass
    FROM tickets t JOIN orders o ON o.id=t.order_id JOIN seats s ON s.id=t.seat_id
    WHERE t.token_digest=proof AND t.performance_id=pid AND o.status='confirmed'
    FOR SHARE OF o FOR UPDATE OF t;
  IF NOT FOUND OR pass.status='revoked' THEN
    RAISE EXCEPTION 'INVALID_TICKET' USING ERRCODE='TM404';
  END IF;
  IF pass.status='used' THEN RAISE EXCEPTION 'ALREADY_ADMITTED' USING ERRCODE='TM409'; END IF;
  checked:=clock_timestamp();
  IF checked>=show_info.ends_at THEN RAISE EXCEPTION 'ENTRY_CLOSED' USING ERRCODE='TM409'; END IF;
  UPDATE tickets SET status='used',used_at=checked WHERE id=pass.id AND status='valid';
  IF NOT FOUND THEN RAISE EXCEPTION 'ALREADY_ADMITTED' USING ERRCODE='TM409'; END IF;
  INSERT INTO audit_log(actor_id,action,target_type,target_id,reason,outcome,created_at)
    VALUES(actor_id(),'ticket.admit','ticket',pass.id,pid::text,'admitted',checked);
  RETURN jsonb_build_object('section',pass.section,'row',pass.row_label,'label',pass.seat_label,'usedAt',checked);
END $$;
REVOKE EXECUTE ON FUNCTION admission(uuid,uuid,bytea) FROM PUBLIC;
