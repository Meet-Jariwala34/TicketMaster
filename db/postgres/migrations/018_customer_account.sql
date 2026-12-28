-- Existing users get private defaults without a backfill. Store only a derived thumbnail.
ALTER TABLE user_profiles
  ADD COLUMN city text,
  ADD COLUMN languages text[] NOT NULL DEFAULT '{}',
  ADD COLUMN genres text[] NOT NULL DEFAULT '{}',
  ADD COLUMN personalized boolean NOT NULL DEFAULT false,
  ADD COLUMN remember boolean NOT NULL DEFAULT false,
  ADD COLUMN reminders boolean NOT NULL DEFAULT false,
  ADD COLUMN offers boolean NOT NULL DEFAULT false,
  ADD COLUMN recent uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(recent)<=12),
  ADD COLUMN photo bytea CHECK (octet_length(photo)<=65536),
  ADD COLUMN revision integer NOT NULL DEFAULT 0;

-- No table write privileges. Serialize opt-out, tracking, profile edits and closure
-- against the same buyer row used by seat reservations.
CREATE FUNCTION customer_change(op text, data jsonb, image_data bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid:=actor_id(); eid uuid;
BEGIN
  PERFORM 1 FROM users WHERE id=uid AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LOGIN_REQUIRED' USING ERRCODE='TM401'; END IF;
  IF op='view' THEN
    eid:=(data->>'id')::uuid;
    UPDATE user_profiles SET recent=(array_prepend(eid,array_remove(recent,eid)))[1:12]
      WHERE user_id=uid AND remember AND recent[1] IS DISTINCT FROM eid
        AND EXISTS(SELECT FROM public_performances WHERE event_id=eid);
    RETURN;
  ELSIF op='clear' THEN
    UPDATE user_profiles SET recent='{}' WHERE user_id=uid;
    RETURN;
  END IF;
  INSERT INTO user_profiles(user_id) VALUES(uid) ON CONFLICT DO NOTHING;
  IF op='photo' THEN
    UPDATE user_profiles SET photo=image_data,avatar_asset_id=NULL WHERE user_id=uid;
  ELSIF op='save' THEN
    UPDATE user_profiles SET city=nullif(data->>'city',''), bio=nullif(data->>'bio',''),
      birth_date=nullif(data->>'birthday','')::date,
      interests=ARRAY(SELECT jsonb_array_elements_text(data->'interests')),
      languages=ARRAY(SELECT jsonb_array_elements_text(data->'languages')),
      genres=ARRAY(SELECT jsonb_array_elements_text(data->'genres')),
      personalized=(data->>'personalized')::boolean,remember=(data->>'remember')::boolean,
      recent=CASE WHEN (data->>'remember')::boolean THEN recent ELSE '{}' END,
      reminders=(data->>'reminders')::boolean,offers=(data->>'offers')::boolean,revision=revision+1
      WHERE user_id=uid AND revision=(data->>'revision')::integer;
    IF NOT FOUND THEN RAISE EXCEPTION 'STALE_PROFILE' USING ERRCODE='TM409'; END IF;
    UPDATE users SET display_name=data->>'name',phone_e164=nullif(data->>'phone','') WHERE id=uid;
  ELSE RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='TM400';
  END IF;
END $$;

CREATE FUNCTION customer_sessions(access_key bytea, remove_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid:=actor_id(); current_id uuid;
BEGIN
  SELECT id INTO current_id FROM sessions WHERE user_id=uid AND token_digest=access_key
    AND revoked_at IS NULL AND access_until>now() AND expires_at>now();
  IF NOT FOUND THEN RAISE EXCEPTION 'LOGIN_REQUIRED' USING ERRCODE='TM401'; END IF;
  IF remove_id IS NOT NULL THEN
    UPDATE sessions SET revoked_at=now() WHERE id=remove_id AND id<>current_id AND user_id=uid
      AND revoked_at IS NULL AND expires_at>now();
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='TM404'; END IF;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'current',id=current_id,
    'created',created_at,'expires',expires_at) ORDER BY created_at DESC)
    FROM sessions WHERE user_id=uid AND revoked_at IS NULL AND expires_at>now()),'[]');
END $$;

-- Recheck the verified password hash under lock in case of a concurrent reset.
-- Preserve the user ID for financial and audit records. Closed users cannot log in.
CREATE FUNCTION customer_close(expected text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid:=actor_id();
BEGIN
  PERFORM 1 FROM users WHERE id=uid AND status='active' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM credentials WHERE user_id=uid AND password_hash=expected)
    THEN RAISE EXCEPTION 'INVALID_CREDENTIALS' USING ERRCODE='TM401'; END IF;
  IF EXISTS(SELECT FROM user_roles WHERE user_id=uid AND role<>'buyer')
     OR EXISTS(SELECT FROM host_members WHERE user_id=uid)
    THEN RAISE EXCEPTION 'MANAGED_ACCOUNT' USING ERRCODE='TM409'; END IF;
  IF EXISTS(SELECT FROM holds WHERE buyer_id=uid AND status='active' AND expires_at>now())
     OR EXISTS(SELECT FROM orders o JOIN payment_attempts a ON a.order_id=o.id
       LEFT JOIN refunds r ON r.attempt_id=a.id WHERE o.buyer_id=uid AND
         (a.status='authorized' OR (a.status='pending' AND a.provider='stripe') OR r.status='pending'))
     OR EXISTS(SELECT FROM orders o JOIN performances p ON p.id=o.performance_id
       WHERE o.buyer_id=uid AND o.status='confirmed' AND p.ends_at>now())
    THEN RAISE EXCEPTION 'ACTIVE_BOOKINGS' USING ERRCODE='TM409'; END IF;
  UPDATE users SET display_name='Deleted account',email=gen_random_uuid()::text||'@closed.invalid',
    phone_e164=NULL,email_verified_at=NULL,status='closed' WHERE id=uid;
  UPDATE sessions SET revoked_at=now() WHERE user_id=uid AND revoked_at IS NULL;
  DELETE FROM password_resets WHERE user_id=uid;
  DELETE FROM credentials WHERE user_id=uid;
  DELETE FROM user_profiles WHERE user_id=uid;
  DELETE FROM favorites WHERE user_id=uid;
  DELETE FROM reviews WHERE user_id=uid;
END $$;
REVOKE EXECUTE ON FUNCTION customer_change(text,jsonb,bytea),customer_sessions(bytea,uuid),customer_close(text) FROM PUBLIC;
