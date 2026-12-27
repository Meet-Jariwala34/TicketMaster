-- The same physical seat has independent inventory at each performance.
CREATE TABLE performance_seats (
  performance_id uuid NOT NULL, seat_id uuid NOT NULL, map_id uuid NOT NULL, tier_id uuid NOT NULL,
  hold_id uuid, order_id uuid,
  state text GENERATED ALWAYS AS
    (CASE WHEN order_id IS NOT NULL THEN 'sold'
          WHEN hold_id IS NOT NULL THEN 'held' ELSE 'available' END) STORED,
  PRIMARY KEY (performance_id, seat_id),
  FOREIGN KEY (performance_id, map_id) REFERENCES performances (id, map_id),
  FOREIGN KEY (map_id, seat_id) REFERENCES seats (map_id, id),
  FOREIGN KEY (performance_id, tier_id) REFERENCES price_tiers (performance_id, id),
  CHECK (num_nonnulls(hold_id, order_id) <= 1)
);
CREATE INDEX inventory_active_holds ON performance_seats (hold_id) WHERE hold_id IS NOT NULL;
CREATE INDEX inventory_sales ON performance_seats (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES users,
  performance_id uuid NOT NULL, currency text NOT NULL,
  price_version integer NOT NULL CHECK (price_version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND isfinite(expires_at)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','expired','converted')),
  FOREIGN KEY (performance_id, currency) REFERENCES performances (id, currency),
  UNIQUE (id, performance_id), UNIQUE (id, buyer_id, performance_id, currency)
);
CREATE INDEX expiring_holds ON holds (expires_at, id) WHERE status = 'active';
CREATE INDEX buyer_holds ON holds (buyer_id, created_at DESC);

-- Item prices are snapshots. A later tier price edit cannot change the quote.
CREATE TABLE hold_items (
  hold_id uuid NOT NULL, performance_id uuid NOT NULL, seat_id uuid NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor BETWEEN 0 AND price_minor),
  line_total_minor bigint GENERATED ALWAYS AS
    (price_minor - discount_minor + fee_minor + tax_minor) STORED,
  PRIMARY KEY (hold_id, performance_id, seat_id),
  FOREIGN KEY (hold_id, performance_id) REFERENCES holds (id, performance_id),
  FOREIGN KEY (performance_id, seat_id) REFERENCES performance_seats
);
ALTER TABLE performance_seats ADD CONSTRAINT held_seat_has_item
  FOREIGN KEY (hold_id, performance_id, seat_id) REFERENCES hold_items;

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id uuid NOT NULL UNIQUE,
  buyer_id uuid NOT NULL, performance_id uuid NOT NULL,
  currency text NOT NULL, total_minor bigint NOT NULL CHECK (total_minor >= 0),
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment','confirmed','cancelled','expired','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (hold_id, buyer_id, performance_id, currency)
    REFERENCES holds (id, buyer_id, performance_id, currency),
  UNIQUE (id, hold_id), UNIQUE (id, total_minor, currency)
);
CREATE INDEX orders_buyer_page ON orders (buyer_id, created_at DESC, id DESC);
CREATE INDEX orders_by_performance ON orders (performance_id, created_at DESC, id DESC);

CREATE TABLE order_items (
  order_id uuid NOT NULL, hold_id uuid NOT NULL, performance_id uuid NOT NULL, seat_id uuid NOT NULL,
  PRIMARY KEY (order_id, performance_id, seat_id),
  FOREIGN KEY (order_id, hold_id) REFERENCES orders (id, hold_id),
  FOREIGN KEY (hold_id, performance_id, seat_id) REFERENCES hold_items
);
ALTER TABLE performance_seats ADD CONSTRAINT sold_seat_has_item
  FOREIGN KEY (order_id, performance_id, seat_id) REFERENCES order_items;

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL, performance_id uuid NOT NULL, seat_id uuid NOT NULL,
  token_digest bytea UNIQUE NOT NULL CHECK (octet_length(token_digest) = 32),
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','used','revoked')),
  issued_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz,
  CHECK ((status = 'used') = (used_at IS NOT NULL)),
  FOREIGN KEY (order_id, performance_id, seat_id) REFERENCES order_items
);
CREATE UNIQUE INDEX one_live_ticket ON tickets (performance_id, seat_id) WHERE status IN ('valid','used');
CREATE INDEX tickets_by_order ON tickets (order_id);

CREATE TABLE request_keys (
  buyer_id uuid REFERENCES users,
  operation text CHECK (length(operation) BETWEEN 1 AND 80),
  request_key text CHECK (length(request_key) BETWEEN 1 AND 128),
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
  response_code smallint CHECK (response_code BETWEEN 200 AND 599), response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  PRIMARY KEY (buyer_id, operation, request_key),
  CHECK ((response_code IS NULL) = (response_body IS NULL))
);
CREATE INDEX request_key_expiry ON request_keys (expires_at);
