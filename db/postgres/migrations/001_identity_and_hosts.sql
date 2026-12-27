-- Business accounts are separate from PostgreSQL login roles.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  email text NOT NULL CHECK (email = btrim(email) AND length(email) BETWEEN 3 AND 320),
  email_verified_at timestamptz,
  phone_e164 text CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_ci ON users (lower(email));

CREATE TABLE user_profiles (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  avatar_asset_id text, bio text CHECK (length(bio) <= 2000),
  interests text[] NOT NULL DEFAULT '{}', birth_date date
);
CREATE TABLE credentials (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_roles (
  user_id uuid REFERENCES users ON DELETE CASCADE,
  role text CHECK (role IN ('buyer','admin','support','finance')),
  PRIMARY KEY (user_id, role)
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  token_digest bytea UNIQUE NOT NULL CHECK (octet_length(token_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz
);
CREATE INDEX sessions_by_user ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- The session is the refresh family. Each token has at most one successor.
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  parent_id uuid UNIQUE CHECK (parent_id <> id),
  token_digest bytea UNIQUE NOT NULL CHECK (octet_length(token_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz,
  UNIQUE (session_id, id),
  FOREIGN KEY (session_id, parent_id) REFERENCES refresh_tokens (session_id, id)
);
CREATE UNIQUE INDEX one_refresh_root ON refresh_tokens (session_id) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX one_unconsumed_refresh ON refresh_tokens (session_id) WHERE consumed_at IS NULL;
CREATE TABLE password_resets (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz
);
CREATE INDEX reset_by_user ON password_resets (user_id) WHERE consumed_at IS NULL;
CREATE INDEX reset_expiry ON password_resets (expires_at);

CREATE TABLE hosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('individual','organization')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended')),
  bio text, logo_asset_id text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE host_members (
  host_id uuid REFERENCES hosts ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','editor','finance','viewer')),
  PRIMARY KEY (host_id, user_id)
);
CREATE INDEX hosts_by_member ON host_members (user_id, host_id);
