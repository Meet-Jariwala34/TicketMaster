# Architecture, data and capacity

[Folder guide](../README.md) · [Seat and payment rules](booking.md) · [Feature index](features.md)

## Two paths through the system

| | Browse an event | Buy a ticket |
| --- | --- | --- |
| Access | Anonymous for published data | Signed-in buyer with permission for that order |
| Route | CDN → gateway → Express browse routes → discovery | Gateway → Express commerce routes → booking and payments |
| Reads | Cached public pages, Redis, search index, event documents | PostgreSQL primary for ownership, current price and payment state |
| When a dependency fails | Use bounded stale public data, hide unreliable availability, offer a simpler listing | If ownership cannot be proven, decline the hold or show payment pending and reconcile |
| Main test | Page is useful even when recommendations time out | Concurrent requests cannot produce two owners of the same seat |

Keep a public response identical for every visitor who shares its cache key. Include relevant city, language, currency, filters and data version. Load favorites, order history and personal recommendations separately with private cache controls. A CDN must bypass authenticated or personalized responses by default. Invalidate withdrawn listings quickly and check sale status again on every hold and confirmation.

### A host publishes a show

1. A member of the organization signs in. The API checks their permission for that organization and validates the venue, time zone, currency and seating plan.
2. Catalog creates a draft event and scheduled performances. Booking builds a unique set of inventory rows for each performance from a versioned seat map. Large imports can run as jobs. Publish only after checking seat counts and prices.
3. Commit publication and an outbox row in the same PostgreSQL transaction. An outbox is a durable record of work that must follow a committed change.
4. The [Phase 5 worker](discovery.md) builds public documents and updates search. Use separate delivery records per destination so one failed index update can retry independently. Ignore older versions, including updates arriving after an unpublish. Purge affected cache keys and monitor the oldest undelivered change.
5. The host sees the committed change immediately in their dashboard. Public discovery may lag. Show indexing status and keep a direct link to the listing.

### One event can have many performances

An **event** is the title people search for. A **performance** is a specific occurrence at one venue, in one hall or stadium, at one time. A **seat** belongs to a seating plan. The same seat can be sold again at another performance.

```text
Host organization
└── Event · The Last Orbit
    ├── Performance P1 · River Cinema, Hall 2 · 18:00
    │   ├── A12 · held by buyer 1
    │   └── A13 · available
    ├── Performance P2 · River Cinema, Hall 2 · 21:00
    │   └── A12 · available
    └── Performance P3 · Central Cinema, Hall 1 · 20:00
        └── A12 · sold
```

Store instants in UTC and the venue's IANA time zone separately. Filter a local calendar day using its actual start and end, including daylight-saving changes. Use a seat ID tied to the hall and plan version. A printed seat label alone is ambiguous. Freeze the plan for a performance once holds begin, or use an audited migration that protects existing bookings.

## Model and control of writes

| Module | Key records | Ownership rule |
| --- | --- | --- |
| `identity` | Users, verified contacts, password hashes, sessions, refresh families, reset tokens, profiles, interests, roles | One account can be a buyer and staff member. Keep personal fields private by default. Collect age only where needed. |
| `hosts` | Organizations, members, assigned roles, host profiles and media references | A host can be an individual or a company. Scope each staff action to a specific organization. |
| `catalog` | Events, talent, locations, venues, halls, seat maps, performances, price tiers, sale windows | One event belongs to a host. A performance references the event and a venue plan. Store media IDs and editorial metadata with the listing. |
| `discovery` | Public event summaries, searchable performance records, trending aggregates and recommendation lists | Only published fields enter the public index. Phase 5 uses an event document with nested performances. Match city, local date and price inside one nested performance and page through distinct events. |
| `engagement` | Favorites, moderated event and host reviews, permitted activity events | Unique favorite per user and event. Recompute ratings from approved reviews. Separate anonymous analytics from account data. |
| `booking` | Performance seats, holds, hold items, orders, order items, tickets, request keys | One current inventory row per performance and seat. An order belongs to the authenticated buyer. Preserve the accepted item prices. |
| `payments` | Payment attempts, provider event inbox, refunds, ledger entries and payouts | A payment belongs to an order. Use integer minor units and currency codes. Derive payment history from entries. Avoid storing card details. |
| `admin` | Audit records, operational tasks, promotions and derived financial reports | Use explicit permissions and MFA for privileged changes. Invoke the owning module for user, host and event changes. Retain financial history through corrections and reversals. |

Resolve host event lists and payment history through indexed relationships. Embedding ever-growing arrays in a user or host profile makes every update contend on one record. Compute financial reports by currency from fees, refunds, taxes, chargebacks, payouts and recorded costs. Ticket sales volume alone cannot establish profit.

**Authorization.** Allow public reads only for published resources. Require buyer permission for holds, purchases and personal tickets. Require host membership and an appropriate permission for the specific organization in the request. Scope administrators by action and log the actor, target, reason and result. A public registration request can never grant an admin role. Disable users or archive listings with existing transactions through a controlled flow.

## Data stores and rollout

All six requested technologies have a defined job. Activate each secondary store behind an adapter when the corresponding feature is built. Each extra copy brings lag, maintenance and recovery work.

| Store | Purpose and reason | Failure behavior |
| --- | --- | --- |
| PostgreSQL | Authoritative accounts, catalog writes, prices, inventory, orders and money. Constraints and transactions enforce relationships. Start with indexed public queries and a durable outbox. | Route a performance to one fenced writer. Use synchronous durable replication for acknowledged sales when protection from writer loss is required. If failover safety is uncertain, pause writes and reconcile. |
| Redis | Cache repeated public lookups, use short TTLs with jitter, combine identical misses and enforce distributed request limits. | Cap fallback traffic to the database. A cache loss must never release a seat. Keep security limits separate from evictable page data. |
| Elasticsearch | Full-text search, autocomplete, geo filters, dates, host and ranking. Store normalized terms and stable tie-breakers. | Serve cached results or a restricted indexed browse query within budget. Rebuild via a new index and swap the alias. |
| MongoDB | Read-optimized event pages with variable cast and metadata, plus separate per-user recommendation documents. This avoids repeated joins on hot pages. | Rebuild event documents from authoritative data. Omit recommendations during an outage and provide a bounded catalog fallback. |
| Cassandra | High-volume append-heavy activity for views and trend calculations. Add when measured writes justify it. Partition by event, time bucket and shard to spread popular shows. | Buffer within limits or sample noncritical analytics. Use retention policies and event IDs for replay. Keep this workload away from money and seat writes. |
| Cloudinary | Store media, resize posters for device widths and deliver WebP or AVIF with fallback. | Verify uploads before publication. Use a reserved-size placeholder if delivery fails. Keep original asset recovery separate from database recovery. |

For background work start with PostgreSQL outbox and job tables. Workers claim small batches using short transactions with `FOR UPDATE SKIP LOCKED`, record a lease and perform external work after commit. Reclaim expired leases. Keep financial recovery jobs separate from media and analytics jobs. Introduce a broker if measured queue lag or database load warrants it. Preserve deduplication and the outbox on migration.

## HTTP boundaries

Use `/api/v1` as the base path. Express maps errors to stable codes and field errors. Use an authenticated same-origin session, CSRF validation on browser mutations and a provider signature on the webhook. Validate data on the server, even when React already validated it.

| Endpoint | Allowed caller | Purpose |
| --- | --- | --- |
| `GET /events?q=&city=&hostId=&date=&sort=&cursor=&limit=` | Anyone | Search by name, location, company, local date and trending rank. Bound page size and allowlist sort keys. |
| `GET /events/{id}` and `GET /events/{id}/performances` | Anyone | Public details, reviews summary, artists, locations and scheduled performances. Paginate lists. |
| `GET /performances/{id}/seats?section=` | Anyone | Versioned map and recent availability by section. Exclude buyer identities. |
| `POST /users`, `POST /sessions` | Public, rate limited | Register and sign in. Rotate sessions on privilege change. |
| `POST /hosts` | Signed-in account | Create an organization and start host verification. |
| `POST /hosts/{id}/events`, `PATCH /events/{id}` | Authorized host staff | Create or edit a draft. Use an expected version to prevent lost edits. |
| `POST /events/{id}/performances`, `POST /events/{id}/publish` | Authorized host staff | Schedule a venue, plan, prices and sale window. Check readiness before listing. |
| `POST /holds`, `DELETE /holds/{id}` | Buyer, own resources | Reserve selected seats together or release a live hold. |
| `POST /orders`, `GET /orders/{id}` | Buyer, own resources | Convert a hold to one order and check the latest server status. |
| `POST /orders/{id}/payment-attempts` | Buyer, own resources | Start or resume provider checkout against the stored quote. |
| `POST /webhooks/payments/{provider}` | Verified provider | Record the signed event durably before acknowledging it. |
| `GET /me/tickets`, `PUT /me/favorites/{eventId}` | Signed-in account | Private ticket list and idempotent favorite action. |
| `GET /hosts/{id}/sales` | Authorized host finance staff | Paginated sales and payout reporting for one organization. |
| `/admin/users`, `/admin/hosts`, `/admin/events`, `/admin/reports` | Scoped administrators | Audited operations, moderation and financial summaries. |

For Elasticsearch pagination use a short-lived point-in-time snapshot and `search_after` with a unique tie-breaker. For PostgreSQL use a matching indexed cursor such as `(created_at, id)`. Bind opaque cursors to the query and validate limits. Return `401` for missing login, `403` for forbidden actions, `409` for a seat conflict and `429` with `Retry-After` for throttling. Avoid revealing private resource existence.

## Capacity estimates and latency targets

Daily users do not determine peak requests per second. Here is one reproducible sizing exercise. Replace these assumptions with actual traffic before purchasing capacity.

| Workload | Assumed actions per user per day | Average requests/s | Illustrative 10× peak |
| --- | --- | ---: | ---: |
| 100 million daily visitors | 10 public API reads | 11,574 | 115,741 |
| 10 million daily booking users | 1 hold command | 116 | 1,157 |
| Same booking users | 3 commands total for hold, order and payment start | 347 | 3,472 |

Multiply daily users by actions and divide by 86,400. The last row includes the hold row. Neither includes retries, seat refreshes, static assets, polling or webhooks. Visitors and buyers may overlap. With a hypothetical 95% cache hit rate on eligible reads, 115,741 eligible reads/s leave about 5,787 misses/s. Track cacheability separately from hit rate.

**Flash sale example.** If 500,000 people request a hold within 30 seconds, that is about 16,667 attempts/s for one performance. If 20,000 seats are available and everyone wants two, at most 10,000 such orders can succeed. Admit traffic at a rate the hottest database partition sustained in testing. Use short-lived signed waiting-room passes, per-account limits, bounded queues and a sold-out response. Give existing buyers and payment callbacks their own capacity.

| Metric | Proposed interpretation | Measure separately |
| --- | --- | --- |
| Public information, 10 ms | Aim for p95 ≤ 10 ms for a warm cache hit measured inside the serving region. | End-user network time, cache misses, full-text queries and search-index lag. A worldwide cold search in 10 ms is not a credible guarantee. |
| Booking, 10–100 ms | Aim for p95 ≤ 100 ms for an admitted local hold command through durable commit. Include database pool and lock wait. | Waiting-room time, conflicts, declines, rejected requests, provider redirects, authentication challenges and final payment time. |
| Consistency | Zero duplicate active tickets for a performance seat. | Check with constraints, concurrent tests and reconciliation, including after failover. |

These are targets and examples. Benchmark p50, p95, p99, success rate and rejection rate by route and workload. A fast rejection does not count as a successful reservation.

### How to scale without reorganizing the code

1. Start with one API deployment mounting all route groups. Add load-balanced stateless replicas. Reuse pooled connections and reserve database capacity for workers, migrations and recovery.
2. When read traffic interferes with checkout, deploy the same API image in separate pools. Route `browse` to read replicas of the app, `commerce` and `webhooks` to protected capacity, and `auth` and `management` to their own pool as needed. Keep route groups internal to the same codebase.
3. Scale jobs by queue age and type. Serve reporting reads from a database replica with a lag limit. Keep seat validation, order status after a write and authorization-sensitive reads on the primary.
4. Partition large append-only history by time when measurements support it. If a single writer becomes the constraint, route all seats, orders and payments for a performance to one owning shard and region. Keep one performance per order. Preserve uniqueness on that shard and route retries back to it. More app replicas alone cannot resolve contention on a single seat.
