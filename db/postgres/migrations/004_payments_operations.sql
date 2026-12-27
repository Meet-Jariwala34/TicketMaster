CREATE TABLE payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL, amount_minor bigint NOT NULL CHECK (amount_minor > 0), currency text NOT NULL,
  provider text NOT NULL, provider_key text NOT NULL, provider_payment_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','authorized','captured','failed','voided','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (order_id, amount_minor, currency) REFERENCES orders (id, total_minor, currency),
  UNIQUE (provider, provider_key), UNIQUE (provider, provider_payment_id),
  CHECK (status NOT IN ('authorized','captured','refunded') OR provider_payment_id IS NOT NULL)
);
CREATE INDEX payment_history ON payment_attempts (order_id, created_at DESC);
CREATE UNIQUE INDEX one_payable_attempt ON payment_attempts (order_id)
  WHERE status IN ('pending','authorized','captured','refunded');
CREATE INDEX payment_recovery ON payment_attempts (created_at, id)
  WHERE status IN ('pending','authorized');

-- Insert only after provider signature verification. Persist a redacted event.
CREATE TABLE payment_inbox (
  provider text, provider_event_id text, provider_payment_id text NOT NULL,
  event_kind text NOT NULL, payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
  PRIMARY KEY (provider, provider_event_id)
);
CREATE INDEX payment_inbox_pending ON payment_inbox (received_at) WHERE processed_at IS NULL;
-- One full compensation per charge in the first release.
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL UNIQUE REFERENCES payment_attempts,
  provider_key text UNIQUE NOT NULL, provider_refund_id text,
  reason text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES hosts, external_ref text UNIQUE NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0), currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL CHECK (status IN ('pending','sent','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX host_payouts ON payouts (host_id, created_at DESC);
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES hosts,
  attempt_id uuid REFERENCES payment_attempts, payout_id uuid REFERENCES payouts,
  effect_key text NOT NULL UNIQUE, kind text NOT NULL CHECK
    (kind IN ('sale','tax','fee','refund','chargeback','payout','cost','adjustment')),
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(attempt_id, payout_id) <= 1)
);
CREATE INDEX ledger_by_host ON ledger_entries (host_id, currency, created_at DESC, id DESC);

-- Each destination gets a separate delivery record and a stable deduplication key.
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  destination text NOT NULL, effect_key text NOT NULL, kind text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_token uuid, leased_until timestamptz, completed_at timestamptz, dead_at timestamptz, last_error text,
  UNIQUE (destination, effect_key),
  CHECK ((lease_token IS NULL) = (leased_until IS NULL)),
  CHECK (num_nonnulls(leased_until, completed_at, dead_at) <= 1)
);
CREATE INDEX queue_ready ON outbox (destination, available_at, id)
  WHERE completed_at IS NULL AND dead_at IS NULL;
CREATE INDEX dead_letters ON outbox (dead_at) WHERE dead_at IS NOT NULL;

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES users, action text NOT NULL, target_type text NOT NULL,
  target_id uuid NOT NULL, reason text NOT NULL, outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_by_target ON audit_log (target_type, target_id, created_at DESC);
CREATE TABLE admin_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignee_id uuid REFERENCES users, title text NOT NULL, due_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled'))
);
CREATE INDEX pending_tasks ON admin_tasks (assignee_id, due_at) WHERE status = 'open';
CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid REFERENCES events,
  code text UNIQUE NOT NULL CHECK (code = upper(code) AND btrim(code) <> ''),
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 1 AND 10000),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at)
);
