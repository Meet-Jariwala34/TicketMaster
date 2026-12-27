-- The API receives EXECUTE privileges only. Identity writes run under a
-- dedicated schema owner with a fixed search path, never under caller SQL.
ALTER TABLE sessions ADD COLUMN access_until timestamptz NOT NULL DEFAULT '-infinity';
CREATE FUNCTION auth_register(label text, address text, hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid;
BEGIN
  INSERT INTO users(display_name,email) VALUES(label,lower(address)) RETURNING id INTO uid;
  INSERT INTO credentials(user_id,password_hash) VALUES(uid,hash);
  INSERT INTO user_roles(user_id,role) VALUES(uid,'buyer');
  RETURN uid;
END $$;

CREATE FUNCTION auth_lookup(address text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT password_hash FROM users JOIN credentials ON user_id=id
    WHERE lower(email)=lower(address) AND status='active'
$$;

CREATE FUNCTION auth_login(address text, expected text, access_key bytea, refresh_key bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid; sid uuid; deadline timestamptz := now()+interval '7 days';
BEGIN
  SELECT id INTO uid FROM users WHERE lower(email)=lower(address) AND status='active' FOR UPDATE;
  -- Prevent a password reset between verification and session creation.
  IF uid IS NULL OR NOT EXISTS (SELECT FROM credentials WHERE user_id=uid AND password_hash=expected)
    THEN RETURN NULL; END IF;
  INSERT INTO sessions(user_id,token_digest,access_until,expires_at)
    VALUES(uid,access_key,now()+interval '15 minutes',deadline) RETURNING id INTO sid;
  INSERT INTO refresh_tokens(session_id,token_digest,expires_at) VALUES(sid,refresh_key,deadline);
  RETURN uid;
END $$;

CREATE FUNCTION auth_user(access_key bytea) RETURNS TABLE(id uuid,display_name text,email text,roles text[])
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  SELECT u.id,u.display_name,u.email,ARRAY(SELECT role FROM user_roles WHERE user_id=u.id ORDER BY role)
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_digest=access_key AND s.revoked_at IS NULL AND u.status='active'
      AND s.access_until>now() AND s.expires_at>now()
$$;

CREATE FUNCTION auth_rotate(previous bytea, access_key bytea, refresh_key bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE family sessions%ROWTYPE; old_token refresh_tokens%ROWTYPE;
BEGIN
  SELECT s.* INTO family FROM sessions s JOIN refresh_tokens r ON r.session_id=s.id
    JOIN users u ON s.user_id=u.id WHERE r.token_digest=previous AND u.status='active'
    AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR UPDATE OF s;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT old_token FROM refresh_tokens WHERE token_digest=previous FOR UPDATE;
  IF old_token.consumed_at IS NOT NULL OR old_token.expires_at<=clock_timestamp() THEN
    -- Return false rather than raising so revocation commits on replay.
    UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=family.id;
    RETURN false;
  END IF;
  UPDATE refresh_tokens SET consumed_at=clock_timestamp() WHERE id=old_token.id;
  INSERT INTO refresh_tokens(session_id,parent_id,token_digest,expires_at)
    VALUES(family.id,old_token.id,refresh_key,family.expires_at);
  UPDATE sessions SET token_digest=access_key,
    access_until=least(family.expires_at,clock_timestamp()+interval '15 minutes') WHERE id=family.id;
  RETURN true;
END $$;

CREATE FUNCTION auth_logout(access_key bytea, refresh_key bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
  UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL AND
    (token_digest=access_key OR id IN (SELECT session_id FROM refresh_tokens WHERE token_digest=refresh_key))
$$;

CREATE FUNCTION auth_request_reset(address text, digest bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid;
BEGIN
  SELECT id INTO uid FROM users WHERE lower(email)=lower(address) AND status='active' FOR UPDATE;
  IF uid IS NULL THEN RETURN false; END IF;
  UPDATE password_resets SET consumed_at=now() WHERE user_id=uid AND consumed_at IS NULL;
  INSERT INTO password_resets(user_id,token_digest,expires_at) VALUES(uid,digest,now()+interval '15 minutes');
  RETURN true;
END $$;

CREATE FUNCTION auth_reset(digest bytea, hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ticketing,pg_temp AS $$
DECLARE uid uuid;
BEGIN
  SELECT u.id INTO uid FROM users u JOIN password_resets r ON r.user_id=u.id
    WHERE r.token_digest=digest AND u.status='active' FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE password_resets SET consumed_at=clock_timestamp()
    WHERE token_digest=digest AND consumed_at IS NULL AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO credentials(user_id,password_hash) VALUES(uid,hash)
    ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,changed_at=now();
  UPDATE sessions SET revoked_at=now() WHERE user_id=uid AND revoked_at IS NULL;
  RETURN true;
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ticketing FROM PUBLIC;
