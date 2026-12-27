CREATE TABLE venues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  street_address text NOT NULL, city text NOT NULL, country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  time_zone text NOT NULL,
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX venues_by_city ON venues (country_code, lower(city));
CREATE FUNCTION validate_timezone() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
    RAISE EXCEPTION 'Unknown venue time zone' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER venue_zone BEFORE INSERT OR UPDATE OF time_zone ON venues
  FOR EACH ROW EXECUTE FUNCTION validate_timezone();

CREATE TABLE halls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues,
  name text NOT NULL,
  UNIQUE (venue_id, name)
);
CREATE TABLE seat_maps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_id uuid NOT NULL REFERENCES halls,
  version integer NOT NULL CHECK (version > 0),
  UNIQUE (hall_id, version)
);
CREATE TABLE seats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  map_id uuid NOT NULL REFERENCES seat_maps,
  section text NOT NULL, row_label text NOT NULL, seat_label text NOT NULL,
  accessible boolean NOT NULL DEFAULT false,
  UNIQUE (map_id, section, row_label, seat_label),
  UNIQUE (map_id, id)
);
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES hosts,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
  category text NOT NULL CHECK (btrim(category) <> ''),
  description text NOT NULL DEFAULT '', poster_asset_id text,
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled','archived')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_host_page ON events (host_id, created_at DESC, id DESC);
CREATE INDEX events_public_title ON events (lower(title) text_pattern_ops) WHERE status = 'published';

CREATE TABLE performances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events,
  map_id uuid NOT NULL REFERENCES seat_maps,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  sales_open_at timestamptz NOT NULL, sales_close_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','on_sale','paused','cancelled','completed')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_version integer NOT NULL DEFAULT 1 CHECK (price_version > 0),
  CHECK (starts_at < ends_at AND sales_open_at < sales_close_at AND sales_close_at <= ends_at),
  UNIQUE (id, map_id), UNIQUE (id, currency)
);
CREATE INDEX performances_event_time ON performances (event_id, starts_at, id);
CREATE INDEX performances_map_time ON performances (map_id, starts_at);
CREATE INDEX performances_on_sale ON performances (starts_at, id) WHERE status = 'on_sale';
CREATE TABLE price_tiers (
  performance_id uuid REFERENCES performances,
  id uuid DEFAULT gen_random_uuid(),
  name text NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  PRIMARY KEY (performance_id, id), UNIQUE (performance_id, name)
);

CREATE TABLE favorites (
  user_id uuid REFERENCES users ON DELETE CASCADE,
  event_id uuid REFERENCES events ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX favorites_page ON favorites (user_id, created_at DESC, event_id DESC);
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users, event_id uuid REFERENCES events, host_id uuid REFERENCES hosts,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL CHECK (length(body) <= 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(event_id,host_id) = 1)
);
CREATE UNIQUE INDEX review_per_event ON reviews (user_id,event_id) WHERE event_id IS NOT NULL;
CREATE UNIQUE INDEX review_per_host ON reviews (user_id,host_id) WHERE host_id IS NOT NULL;
CREATE INDEX reviews_event_page ON reviews (event_id, created_at DESC, id DESC)
  WHERE status = 'approved' AND event_id IS NOT NULL;
CREATE INDEX reviews_host_page ON reviews (host_id, created_at DESC, id DESC)
  WHERE status = 'approved' AND host_id IS NOT NULL;
