-- Staff approval belongs to one access token, never the entire account.
ALTER TABLE sessions
  ADD COLUMN admin_code bytea,
  ADD COLUMN admin_deadline timestamptz,
  ADD COLUMN admin_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN admin_until timestamptz;
CREATE FUNCTION reset_staff_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.admin_code=NULL;
  NEW.admin_deadline=NULL;
  NEW.admin_attempts=0;
  NEW.admin_until=NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER reset_staff_access BEFORE UPDATE OF token_digest,revoked_at ON sessions
  FOR EACH ROW EXECUTE FUNCTION reset_staff_access();
CREATE INDEX ledger_period ON ledger_entries(currency,created_at);

-- Private helpers run only inside staff_request or host_sales. Keep signed amounts
-- in minor units. Text prevents loss of precision when jsonb crosses into JS.
CREATE FUNCTION sales_days(org uuid, data jsonb, internal boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE first_day date := (data->>'from')::date; last_day date := (data->>'to')::date;
  result jsonb;
BEGIN
  IF first_day IS NULL OR last_day IS NULL OR last_day-first_day NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'INVALID_PERIOD' USING ERRCODE='TM400';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'day',day,'sales',sales::text,'refunds',refunds::text,'chargebacks',chargebacks::text,
    'net',(sales+refunds+chargebacks)::text,'payouts',payouts::text
  ) || CASE WHEN internal THEN jsonb_build_object(
    'fees',fees::text,'costs',costs::text,'adjustments',adjustments::text,
    'profit',(fees+costs+adjustments)::text,'tax',tax::text
  ) ELSE '{}'::jsonb END ORDER BY day),'[]') INTO result
  FROM (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
      sum(CASE WHEN kind='sale' THEN amount_minor ELSE 0 END) sales,
      sum(CASE WHEN kind='refund' THEN amount_minor ELSE 0 END) refunds,
      sum(CASE WHEN kind='chargeback' THEN amount_minor ELSE 0 END) chargebacks,
      sum(CASE WHEN kind='payout' THEN amount_minor ELSE 0 END) payouts,
      sum(CASE WHEN kind='fee' THEN amount_minor ELSE 0 END) fees,
      sum(CASE WHEN kind='cost' THEN amount_minor ELSE 0 END) costs,
      sum(CASE WHEN kind='adjustment' THEN amount_minor ELSE 0 END) adjustments,
      sum(CASE WHEN kind='tax' THEN amount_minor ELSE 0 END) tax
    FROM ledger_entries
    WHERE currency=data->>'currency' AND (org IS NULL OR host_id=org)
      AND (internal OR kind IN ('sale','refund','chargeback','payout'))
      AND created_at >= (first_day::timestamp AT TIME ZONE 'UTC')
      AND created_at < ((last_day+1)::timestamp AT TIME ZONE 'UTC')
    GROUP BY 1
  ) daily;
  RETURN result;
END $$;

CREATE FUNCTION host_sales(org uuid, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
BEGIN
  PERFORM require_host(org,'read');
  IF NOT EXISTS (SELECT FROM host_members WHERE host_id=org AND user_id=actor_id()
                 AND role IN ('owner','finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  RETURN sales_days(org,data,false);
END $$;

CREATE FUNCTION staff_list(section text, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE result jsonb; after_id uuid; cap int:=least((data->>'limit')::int,50)+1;
  term text:=lower(coalesce(data->>'q',''));
BEGIN
  IF section<>'audit' THEN after_id=(data->>'cursor')::uuid; END IF;
  CASE section
  WHEN 'users' THEN
    SELECT jsonb_agg(q ORDER BY id) INTO result FROM (
      SELECT u.id,display_name AS name,email,status,
        ARRAY(SELECT role FROM user_roles WHERE user_id=u.id ORDER BY role) roles
      FROM users u WHERE (after_id IS NULL OR id>after_id)
        AND (term='' OR strpos(lower(display_name),term)>0 OR lower(email)=term OR id::text=term)
      ORDER BY id LIMIT cap
    ) q;
  WHEN 'hosts' THEN
    SELECT jsonb_agg(q ORDER BY id) INTO result FROM (
      SELECT id,name,kind,status FROM hosts WHERE (after_id IS NULL OR id>after_id)
        AND (term='' OR strpos(lower(name),term)>0 OR id::text=term)
      ORDER BY id LIMIT cap
    ) q;
  WHEN 'events' THEN
    SELECT jsonb_agg(q ORDER BY id) INTO result FROM (
      SELECT e.id,e.title AS name,e.status,e.category,e.host_id AS "hostId",h.name AS host,e.version,
        (SELECT count(*) FROM performances p WHERE p.event_id=e.id AND p.status='on_sale') AS selling,
        (SELECT count(*) FROM performances p WHERE p.event_id=e.id AND p.status='paused') AS paused
      FROM events e JOIN hosts h ON e.host_id=h.id WHERE (after_id IS NULL OR e.id>after_id)
        AND (term='' OR strpos(lower(e.title),term)>0 OR e.id::text=term)
      ORDER BY e.id LIMIT cap
    ) q;
  WHEN 'tasks' THEN
    SELECT jsonb_agg(q ORDER BY id) INTO result FROM (
      SELECT t.id,t.title AS name,t.status,t.due_at AS "dueAt",u.display_name AS assignee
      FROM admin_tasks t LEFT JOIN users u ON t.assignee_id=u.id
      WHERE (after_id IS NULL OR t.id>after_id) AND (term='' OR strpos(lower(t.title),term)>0)
      ORDER BY t.id LIMIT cap
    ) q;
  WHEN 'offers' THEN
    SELECT jsonb_agg(q ORDER BY id) INTO result FROM (
      SELECT o.id,code AS name,discount_bps AS "discountBps",o.event_id AS "eventId",
        o.starts_at AS "startsAt",o.ends_at AS "endsAt",e.title AS event,
        CASE WHEN now()<o.starts_at THEN 'scheduled' WHEN now()>=o.ends_at THEN 'ended'
          ELSE 'in window' END AS status
      FROM offers o LEFT JOIN events e ON e.id=o.event_id
      WHERE (after_id IS NULL OR o.id>after_id) AND (term='' OR strpos(lower(code),term)>0)
      ORDER BY o.id LIMIT cap
    ) q;
  WHEN 'audit' THEN
    SELECT jsonb_agg(q ORDER BY id::bigint DESC) INTO result FROM (
      SELECT id::text,actor_id AS "actorId",action AS name,target_id AS "targetId",reason,
        outcome AS status,created_at AS "createdAt"
      FROM audit_log a WHERE (data->>'cursor' IS NULL OR a.id<(data->>'cursor')::bigint)
        AND (term='' OR strpos(lower(action),term)>0 OR target_id::text=term)
      ORDER BY a.id DESC LIMIT cap
    ) q;
  ELSE RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END CASE;
  RETURN coalesce(result,'[]');
END $$;

-- No generic table or column name is accepted. Preserve sales history and
-- serialize status changes against the locks taken by reserve_seats.
CREATE FUNCTION staff_change(section text, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE target uuid:=(data->>'id')::uuid; op text:=data->>'action'; why text:=btrim(data->>'reason');
  org uuid:=(data->>'hostId')::uuid; old_state text; outcome_value text;
  revision bigint; person uuid:=(data->>'ownerId')::uuid; effect text; amount bigint;
BEGIN
  IF why IS NULL OR length(why) NOT BETWEEN 5 AND 500 OR op IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE='TM400';
  END IF;
  IF section='users' AND op='create' THEN
    -- The account holder sets their own password via the one-time email flow.
    INSERT INTO users(display_name,email) VALUES(data->>'name',data->>'email') RETURNING id,status INTO target,outcome_value;
    INSERT INTO user_roles VALUES(target,'buyer');
  ELSIF section='users' THEN
    SELECT status INTO old_state FROM users WHERE id=target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
    IF target=actor_id() OR EXISTS (SELECT FROM user_roles WHERE user_id=target AND role<>'buyer') THEN
      RAISE EXCEPTION 'PROTECTED_ACCOUNT' USING ERRCODE='TM403';
    END IF;
    IF op='rename' AND old_state<>'closed' THEN
      UPDATE users SET display_name=data->>'name' WHERE id=target;
      outcome_value=old_state;
    ELSIF (op='suspend' AND old_state='active') OR (op='restore' AND old_state='suspended')
       OR (op='close' AND old_state<>'closed') THEN
      IF op='close' AND EXISTS (SELECT FROM host_members WHERE user_id=target AND role='owner') THEN
        RAISE EXCEPTION 'OWNER_PROTECTED' USING ERRCODE='TM409';
      END IF;
      IF op<>'restore' AND EXISTS (SELECT FROM holds WHERE buyer_id=target AND status='active' AND expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'ACTIVE_HOLDS' USING ERRCODE='TM409';
      END IF;
      outcome_value=CASE op WHEN 'restore' THEN 'active' WHEN 'close' THEN 'closed' ELSE 'suspended' END;
      UPDATE users SET status=outcome_value WHERE id=target;
      UPDATE sessions SET revoked_at=now() WHERE user_id=target AND revoked_at IS NULL;
      UPDATE password_resets SET consumed_at=now() WHERE user_id=target AND consumed_at IS NULL;
    END IF;
  ELSIF section='hosts' AND op='create' THEN
    PERFORM 1 FROM users WHERE id=person AND status='active' AND id<>actor_id() FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_OWNER' USING ERRCODE='TM400'; END IF;
    INSERT INTO hosts(name,kind) VALUES(data->>'name',data->>'kind') RETURNING id,status INTO target,outcome_value;
    INSERT INTO host_members VALUES(target,person,'owner');
  ELSIF section='hosts' AND op='verify' THEN
    RETURN admin_verify_host(target,why);
  ELSIF section='hosts' THEN
    SELECT status INTO old_state FROM hosts WHERE id=target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
    IF EXISTS (SELECT FROM host_members WHERE host_id=target AND user_id=actor_id()) THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
    END IF;
    IF op='rename' THEN
      UPDATE hosts SET name=data->>'name' WHERE id=target;
      outcome_value=old_state;
    ELSIF (op='suspend' AND old_state='verified') OR (op='restore' AND old_state='suspended') THEN
      IF op='suspend' AND EXISTS (
        SELECT FROM holds h JOIN performances p ON p.id=h.performance_id JOIN events e ON e.id=p.event_id
        WHERE e.host_id=target AND h.status='active' AND h.expires_at>clock_timestamp()
      ) THEN RAISE EXCEPTION 'ACTIVE_HOLDS' USING ERRCODE='TM409'; END IF;
      outcome_value=CASE WHEN op='restore' THEN 'verified' ELSE 'suspended' END;
      UPDATE hosts SET status=outcome_value WHERE id=target;
    END IF;
  ELSIF section='events' THEN
    IF op<>'create' THEN
      SELECT status,version,host_id INTO old_state,revision,org FROM events WHERE id=target FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
      IF revision IS DISTINCT FROM (data->>'expectedVersion')::bigint THEN
        RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE='TM409';
      END IF;
    END IF;
    PERFORM 1 FROM hosts WHERE id=org AND status<>'suspended' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
    IF EXISTS (SELECT FROM host_members WHERE host_id=org AND user_id=actor_id()) THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
    END IF;
    IF op='create' THEN
      INSERT INTO events(host_id,title,category) VALUES(org,data->>'name',data->>'category')
        RETURNING id,status,version INTO target,outcome_value,revision;
    ELSIF old_state='draft' AND op IN ('rename','archive') THEN
      IF op='archive' THEN
        UPDATE performances SET status='cancelled' WHERE event_id=target AND status='draft';
      END IF;
      UPDATE events SET title=coalesce(data->>'name',title),
        status=CASE WHEN op='archive' THEN 'archived' ELSE 'draft' END
        WHERE id=target RETURNING status,version INTO outcome_value,revision;
    ELSIF old_state='published' AND op IN ('pause','resume') THEN
      IF op='pause' AND EXISTS (
        SELECT FROM holds h JOIN performances p ON p.id=h.performance_id
        WHERE p.event_id=target AND h.status='active' AND h.expires_at>clock_timestamp()
      ) THEN RAISE EXCEPTION 'ACTIVE_HOLDS' USING ERRCODE='TM409'; END IF;
      UPDATE performances SET status=CASE op WHEN 'pause' THEN 'paused' ELSE 'on_sale' END
        WHERE event_id=target AND status=CASE op WHEN 'pause' THEN 'on_sale' ELSE 'paused' END
          AND sales_close_at>now();
      IF FOUND THEN
        UPDATE events SET version=version+1 WHERE id=target RETURNING version INTO revision;
        outcome_value=CASE op WHEN 'pause' THEN 'paused' ELSE 'on_sale' END;
      END IF;
    END IF;
  ELSIF section='tasks' THEN
    IF op='create' THEN
      INSERT INTO admin_tasks(title,assignee_id,due_at) VALUES(data->>'name',actor_id(),(data->>'dueAt')::timestamptz)
        RETURNING id,status INTO target,outcome_value;
    ELSIF op IN ('done','cancelled') THEN
      UPDATE admin_tasks SET status=op WHERE id=target AND status='open' RETURNING status INTO outcome_value;
    END IF;
  ELSIF section='offers' AND op='create' THEN
    INSERT INTO offers(code,event_id,discount_bps,starts_at,ends_at)
      VALUES(data->>'code',(data->>'eventId')::uuid,(data->>'discountBps')::int,
        (data->>'startsAt')::timestamptz,(data->>'endsAt')::timestamptz) RETURNING id INTO target;
    outcome_value='recorded';
  ELSIF section='entries' AND op='create' AND data->>'kind' IN ('cost','fee') THEN
    effect='manual:'||actor_id()||':'||(data->>'key');
    amount=(data->>'amountMinor')::bigint;
    IF amount<=0 THEN RAISE EXCEPTION 'INVALID_AMOUNT' USING ERRCODE='TM400'; END IF;
    IF data->>'kind'='cost' THEN amount=-amount; END IF;
    INSERT INTO ledger_entries(host_id,effect_key,kind,amount_minor,currency)
      VALUES(org,effect,data->>'kind',amount,data->>'currency')
      ON CONFLICT(effect_key) DO NOTHING RETURNING id INTO target;
    IF NOT FOUND THEN
      SELECT l.id INTO target FROM ledger_entries l JOIN audit_log a ON a.target_id=l.id
        WHERE l.effect_key=effect AND l.host_id=org AND l.kind=data->>'kind' AND l.amount_minor=amount
          AND l.currency=data->>'currency' AND a.action='entries.create' AND a.reason=why;
      IF NOT FOUND THEN RAISE EXCEPTION 'KEY_REUSED' USING ERRCODE='TM409'; END IF;
      RETURN jsonb_build_object('id',target,'status','recorded');
    END IF;
    outcome_value='recorded';
  END IF;
  IF outcome_value IS NULL THEN RAISE EXCEPTION 'INVALID_TRANSITION' USING ERRCODE='TM409'; END IF;
  INSERT INTO audit_log(actor_id,action,target_type,target_id,reason,outcome)
    VALUES(actor_id(),section||'.'||op,section,target,why,outcome_value);
  RETURN jsonb_strip_nulls(jsonb_build_object('id',target,'status',outcome_value,'version',revision));
END $$;

-- The web login has EXECUTE on this entry point only. Look up the access
-- digest again here, including for reads. Serialize retries on the session.
CREATE FUNCTION staff_request(access_key bytea, section text, data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE who uuid:=actor_id(); family sessions; roles text[]; permission text;
BEGIN
  SELECT s.* INTO family FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.user_id=who AND s.token_digest=access_key AND s.revoked_at IS NULL AND u.status='active'
    FOR UPDATE OF s;
  IF NOT FOUND OR family.access_until<=clock_timestamp() OR family.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'LOGIN_REQUIRED' USING ERRCODE='TM401';
  END IF;
  SELECT array_agg(role) INTO roles FROM user_roles WHERE user_id=who;
  IF NOT coalesce('admin'=ANY(roles) OR
      ('finance'=ANY(roles) AND section IN ('challenge','verify','reports')) OR
      ('support'=ANY(roles) AND (section IN ('challenge','verify','tasks') OR
        (section IN ('users','hosts','events') AND NOT data ? 'action'))),false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
  END IF;
  IF section='challenge' THEN
    UPDATE sessions SET admin_code=decode(data->>'digest','hex'),admin_attempts=0,
      admin_deadline=clock_timestamp()+interval '5 minutes',admin_until=NULL WHERE id=family.id;
    RETURN jsonb_build_object('accepted',true);
  ELSIF section='verify' THEN
    IF family.admin_deadline>clock_timestamp() AND family.admin_attempts<5 AND
        family.admin_code=decode(data->>'digest','hex') THEN
      UPDATE sessions SET admin_code=NULL,admin_deadline=NULL,
        admin_until=least(access_until,clock_timestamp()+interval '10 minutes')
        WHERE id=family.id RETURNING admin_until INTO family.admin_until;
      RETURN jsonb_build_object('until',family.admin_until);
    END IF;
    -- Return a denial so the failed attempt commits before Express sends 403.
    UPDATE sessions SET admin_attempts=least(admin_attempts+1,5) WHERE id=family.id;
    RETURN jsonb_build_object('denied',true);
  END IF;
  IF family.admin_until IS NULL OR family.admin_until<=clock_timestamp() THEN
    RAISE EXCEPTION 'STEP_UP_REQUIRED' USING ERRCODE='TM403';
  END IF;
  IF data ? 'action' THEN
    IF section NOT IN ('users','hosts','events','tasks','offers','entries') THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='TM403';
    END IF;
    RETURN staff_change(section,data);
  ELSIF section='reports' THEN
    RETURN sales_days((data->>'hostId')::uuid,data,true);
  END IF;
  RETURN staff_list(section,data);
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
