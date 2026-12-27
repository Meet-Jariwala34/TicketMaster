# Phase 2 · Ticketing database

[Project overview](../README.md) · [Full schema and index reference](schema.md) · [Booking transaction plan](booking.md) · [Integration tests](../tests/integration/database.test.js)

Every scheduled performance owns an independent set of seats. The pair `(performance_id, seat_id)` identifies the row that competing buyers must lock. A separate order records the accepted price and a separate ticket records the right to enter.

![PostgreSQL booking relationships](erd.svg)

The diagram shows the main purchase path. The [generated reference](schema.md) contains all 34 application tables, 45 foreign keys, three public views and their indexes. The migration history is separate.

## Run locally

Use Node.js 24 LTS (recommended) or 22.18+ on the 22.x line, npm and PostgreSQL 17. The following example starts an isolated local development instance with Docker Compose. Run it in a POSIX shell from the project root. Keep using that shell for the remaining commands. The generated password must be retained privately to reconnect to an existing Docker volume.

```sh
npm ci
export LOCAL_DB_PASSWORD="$(node -p "require('node:crypto').randomBytes(24).toString('hex')")"
export MIGRATION_DATABASE_URL="postgresql://ticketing_owner:${LOCAL_DB_PASSWORD}@127.0.0.1:5432/ticketing_dev"
export TEST_DATABASE_URL="postgresql://ticketing_owner:${LOCAL_DB_PASSWORD}@127.0.0.1:5432/postgres"
export DB_RUNTIME_ROLE=ticketing_api
docker compose -f infra/local/postgres.compose.yml up -d --wait
npm run db:migrate
docker compose -f infra/local/postgres.compose.yml exec -T postgres psql -U ticketing_owner -d ticketing_dev < infra/local/roles.sql
npm run db:grant
npm run db:seed
npm run db:test
```

For repeated use, save those four settings in an ignored root `.env` and pass `--env-file .env` to Docker Compose. The npm commands load the file automatically. For a running PostgreSQL installation, skip Docker, point the URLs at the correct databases, and create a dedicated non-login runtime role before granting access. Run the roles.sql command only on first initialization. The Phase 3 setup helper handles this step automatically. Stop the local container with `docker compose -f infra/local/postgres.compose.yml stop`. Its named volume persists.

| Command | Behavior |
| --- | --- |
| `npm run db:migrate` | Applies numbered SQL files under an advisory transaction lock. Any failure rolls back that batch. Repeated runs check file checksums and skip applied migrations. Append a new migration for changes. |
| `npm run db:grant` | Grants a narrow set of privileges to the pre-existing role named by DB_RUNTIME_ROLE. Run again when the grant list changes. Review existing memberships separately. |
| `npm run db:seed` | Inserts synthetic users and events only into databases ending in `_dev` or `_test`. No real customer data, passwords or payment credentials are included. |
| `npm run db:test` | Creates a new database and temporary unprivileged role with random names on TEST_DATABASE_URL. Drops only those objects after testing. Use a disposable local cluster with permission to create databases and roles. |
| `npm run db:docs` | Reads PostgreSQL metadata, verifies the main relationship diagram against foreign keys and regenerates `docs/schema.md` and `docs/erd.svg`. |

Keep migration and test credentials outside the deployed application. Local Compose gives its bootstrap account elevated privileges. A production migration owner should be dedicated to this schema. A runtime login should inherit only the privileges it needs. Never grant schema ownership, superuser or BYPASSRLS to a browser-facing API role.

### Explore the demo

The seed includes two buyers, one organization manager, two host organizations and three events. Only one event is published. It has two showtimes, each with seats A12 through A21 in the same hall. Prices are INR 250 and INR 300, represented by 25000 and 30000 minor units.

```sql
SELECT p.venue, p.starts_at AT TIME ZONE p.time_zone AS local_start,
       s.row_label || s.seat_label AS seat, s.price_minor, s.currency, s.available
FROM ticketing.public_performances p
JOIN ticketing.public_inventory s ON s.performance_id = p.id
WHERE s.row_label = 'A' AND s.seat_label = '12'
ORDER BY p.starts_at;
```

## How the data fits together

| Area | Primary design choice | Reason |
| --- | --- | --- |
| Accounts | One user, optional profile, separate credentials, roles and scoped host memberships | Buyers can also run events. Removing a staff membership need not delete personal tickets. Password and token material stays outside public views. |
| Host catalog | An event references a host. Performances reference the event and an immutable-by-convention seat map version. | A single movie can run at multiple venues. Use a new plan version when the room changes. Restrict map writes to trusted catalog code. |
| Inventory | Both the seat and the performance reference the same map through composite foreign keys. Prices are scoped to a performance. | Seat A12 from the wrong hall or plan cannot be added to that performance. |
| Checkout | One hold covers one performance. A quote stores the item price, tax, fee and discount in integer minor units. An order references the original hold and buyer. | A price change cannot silently change an existing quote. A different account cannot take over the order. |
| Payments | An order can have multiple failed attempts. A partial unique index allows one pending, authorized, captured or refunded attempt. | Preserve failure history without opening multiple active checkout attempts. Provider references, webhook IDs and refund keys support deduplication. |
| Operations | Separate append-only audit and ledger records. An outbox row records each delivery destination and effect key. | Financial corrections can be recorded as additional entries. A failed search update can retry independently of the receipt. |

Amounts use PostgreSQL `bigint`. The Node pg client normally returns them as strings. Keep them as integer strings or BigInt during calculations and use the correct currency exponent at display time. Never assume all currencies have two decimal places.

### Access boundaries

The database forces row-level security on all application tables. A policy for the migration owner supports regulated maintenance. The restricted runtime role sees published listings, sanitized public inventory and reviews, the current buyer's records, and the host's own authorized drafts. Direct writes to inventory, credentials, payments and role assignments are withheld.

For private browser requests the Express server must verify the session, check that the account is active, acquire one pooled client and begin a transaction. On that same client, bind the verified UUID using `SELECT set_config('ticketing.actor_id',$1,true)`. Clear the setting for anonymous visitors. Always commit or roll back before releasing the connection. The identity setting is trusted backend context. Anyone with arbitrary SQL access could set it. Keep database credentials server-side, parameterize SQL and never take the actor ID from the request body.

The Express API invokes narrowly granted functions for registration, authentication, [host management and event publication](hosts.md), and [seat reservations and pending orders](reservations.md). Venue ownership is assigned to new venues when created. Existing unassigned venues require an operator to establish ownership. The local seed assigns River Cinema to River Arts. Payment settlement has a separate [restricted worker role](../db/postgres/payment-grants.sql). API integration tests use the restricted role. Lower-level booking and payment constraint tests also use the fixture owner to exercise direct writes.

### Storage contract for checkout

1. Lock the performance and check its sale window, status, organization and price version. Lock the complete requested inventory set in seat ID order using `FOR UPDATE`. Reject missing, duplicate or unavailable seats as one group.
2. Insert an active hold with a server-chosen deadline. Insert every quoted item against the current tier. Update the same inventory rows to reference that hold. Check the affected row count and commit together. The maximum duration is five minutes. Store the deadline once on the hold.
3. Create one pending order and its items from that complete quote. The database checks ownership, currency, total and deadline. Persist a stable provider key before making any external call outside the transaction.
4. After a verified payment, start a fresh transaction. Recheck eligibility, lock the affected rows consistently, and record the capture. Confirm the order, switch all seats from the matching hold to that order, mark the hold converted and insert one ticket per item. The deferred constraint checks completeness at commit. Record durable follow-up work in the same transaction.
5. If ownership expired or changed, preserve the new allocation. Record late funds and arrange an idempotent refund or void in a separate recovery transaction. The schema provides the records and prevents an invalid sale. The [Phase 7 worker](payments.md) supports reconciliation and compensation in test mode.

The first release assumes assigned seats, one performance and currency per order, full refunds only, and no automatic resale of sold seats. General admission, partial refunds and resale need additional allocation or accounting rules. Host settlement accounting, tax computation, provider signature verification and admission limits are application responsibilities.

## Index choices

- The inventory primary key supports direct seat locking. Partial indexes on non-null hold and order IDs avoid an extra index entry for unused seats.
- The active hold index orders deadlines for the expiry sweep. The same key ordering supports small batches when traffic spikes.
- Buyer history indexes use time and ID pairs. Host lists page by UUID and published performances by start time and ID. The public title index supports normalized prefix search. Elasticsearch handles more complex discovery.
- Partial indexes keep pending provider events, retry jobs and dead letters separate from processed history. Uniqueness indexes protect ticket issuance and replay keys.
- Many indexes enforce unique or foreign-key targets. They increase write and storage costs. Run `EXPLAIN (ANALYZE, BUFFERS)` on realistic data before adding secondary indexes. Partition append-only history only after measuring growth. Keep cross-partition uniqueness requirements explicit.

## Secondary data stores

These definitions are independent of the PostgreSQL migration runner. No credentials or external writes are required to run the PostgreSQL tests.

| Store | Definition | Contract |
| --- | --- | --- |
| MongoDB | [Collection validators and expiry index](../db/mongodb/001_projections.js) | Run with mongosh against the selected application database. Public pages use event IDs. Private recommendation lists use buyer IDs and expire independently. Check expiry on read because TTL deletion is asynchronous. |
| Elasticsearch | [Event index mapping](../db/elasticsearch/events-v2.json) | [Phase 5](discovery.md) indexes public events with nested performance records. Hidden events are replaced by ID-only tombstones. The v1 mapping is an earlier design. |
| Cassandra | [Activity table](../db/cassandra/001_activity.cql) | Apply in a preconfigured keyspace. Partition by event, UTC hour and deterministic shard. A provisional 30-day TTL limits raw analytics volume. Choose shard count from measured write traffic. |
| Redis | Public cache key convention | Use versioned keys such as `event:v1:{eventId}:{locale}:{currency}` and a short TTL with jitter. Keep personalized data out of shared keys. Redis cannot grant seat ownership. |
| Cloudinary | Asset references on profiles, hosts and events | Store approved asset identifiers. Validate media before publication. Keep credentials and originals outside PostgreSQL. |

Rebuild public projections from committed records via the outbox. Discard out-of-order updates by version and preserve removal tombstones for unpublished events. The JSON, JavaScript and CQL definitions require their own integration checks against the chosen service versions.

## What the tests establish

The PostgreSQL suite covers concurrent reservations from 100 different buyers over a bounded pool of 16 clients, independent showtimes, partial group rollback, mismatched quotes, invalid map assignments, late capture, ticket uniqueness, user isolation, draft editing, reset-token consumption, replay protection and migration drift. It checks index eligibility on small fixtures with sequential scans discouraged. These are correctness checks. They do not measure public API latency, sustained traffic, external provider behavior or recovery from region failure.
