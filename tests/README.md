# Acceptance checks for the 70 features

[Folder guide](../README.md) · [Implementation choices and primary folders](../docs/features.md) · [Booking test scenarios](../docs/booking.md)

Run the [PostgreSQL integration suite](integration/database.test.js) with `npm run db:test` after [database setup](../docs/database.md). The checks below describe application-level targets. The related folder is a second place to look beyond the primary folder in the feature index. Tests involving a payment provider, recovery or heavy traffic belong in an isolated environment.

| # | Feature | Related folder | Expected result |
| ---: | --- | --- | --- |
| 1 | Redis caching | `packages/platform/redis` | An outdated cache entry cannot authorize a seat hold. |
| 2 | Pagination | `modules/discovery/adapters` | A stable result set has no gaps or duplicates across pages. |
| 3 | Brotli compression | `tests/e2e` | A compatible browser receives compressed assets and a fallback client can still load the page. |
| 4 | Lazy images | `apps/web/src/features/discovery` | The first event poster loads before distant offscreen images. |
| 5 | N+1 queries | `tests/integration` | Increasing the page size keeps the number of database queries bounded. |
| 6 | WebP conversion | `packages/ui/components` | A supported phone receives a correctly sized WebP poster. |
| 7 | Search debounce | `tests/e2e` | A rapid sequence of keystrokes triggers one settled search. |
| 8 | Server secrets | `apps/api/src` | No server credential appears in the web build or logs. |
| 9 | Rate limiting | `apps/api/src/middleware` | Excess requests from one account receive 429 while other accounts can proceed. |
| 10 | Argon2id passwords | `tests/integration` | Identical passwords produce different salted hashes and both verify correctly. |
| 11 | Secure cookies | `modules/identity/use-cases` | A login rotates the session ID and sets a Secure, HttpOnly cookie. |
| 12 | SQL injection prevention | `modules/booking/adapters` | User-supplied values are bound separately from SQL text. |
| 13 | Role-based access | `modules/hosts/use-cases` | A host cannot edit another organization’s event. |
| 14 | Automated rollback | `infra/deploy/staging` | An unhealthy canary rolls back without losing an accepted order. |
| 15 | p95 API latency | `packages/platform/telemetry` | A slow booking route is visible separately from cache hits. |
| 16 | API timeouts | `packages/platform/postgres` | A stalled query releases the connection within its deadline. |
| 17 | Backups | `tests/integration` | An isolated restore recovers known orders to the selected point in time. |
| 18 | OpenTelemetry | `apps/worker/src/jobs` | A job can be traced back to its originating API request. |
| 19 | Integration tests | `modules/booking/use-cases` | Only one of two concurrent buyers can hold the same seat. |
| 20 | Structured logs | `apps/api/src/middleware` | A failed request is traceable without revealing cookies or payment data. |
| 21 | Responsive layouts | `packages/ui/tokens` | Checkout fits a narrow phone at increased text size. |
| 22 | Page transitions | `apps/web/src/routes` | The new page receives focus after navigation. |
| 23 | Skeleton loaders | `apps/web/src/features/discovery` | Loading a poster leaves the event card height unchanged. |
| 24 | Empty states | `apps/web/src/features/discovery` | A search with no matches offers a way to clear filters. |
| 25 | Optimistic likes | `apps/web/src/lib` | A rejected favorite update restores the previous state. |
| 26 | Layout stability | `tests/e2e` | The purchase button stays in place while images and prices load. |
| 27 | Job queue | `packages/platform/queue` | A queued receipt survives a worker restart. |
| 28 | Horizontal scaling | `packages/platform/postgres` | Adding API replicas stays within the database connection budget. |
| 29 | Load balancing | `infra/deploy/base` | A draining instance stops receiving new requests. |
| 30 | Circuit breakers | `modules/discovery/adapters` | A recommendations outage leaves public event details usable. |
| 31 | Idempotency and payment retries | `modules/payments/adapters` | Retrying a timed-out payment creates no second charge. |
| 32 | Stateless servers | `modules/identity/adapters` | A different API instance can resume the same buyer’s session. |
| 33 | Database indexes | `modules/booking/adapters` | A seat lookup uses the performance and seat key at realistic data volumes. |
| 34 | Page code splitting | `apps/web/src/app` | A guest never downloads the admin charts on the first page. |
| 35 | Connection pooling | `infra/deploy/base` | Under saturation, pool waits time out and released connections are reused. |
| 36 | Dark mode | `apps/web/src/app` | A saved theme loads correctly after a refresh. |
| 37 | Toasts | `apps/web/src/features/checkout` | A screen reader announces a successful action once. |
| 38 | Form errors | `packages/contracts/http` | The first invalid field receives focus and explains the correction. |
| 39 | Row-level security | `packages/platform/postgres` | A reused database connection cannot expose the previous buyer’s rows. |
| 40 | Payment webhook signatures | `apps/api/src/routes/webhooks` | An invalid signature causes no order or payment change. |
| 41 | Error tracking | `apps/web/src/app` | An exception reaches the right release report without private details. |
| 42 | Feature flags | `apps/api/src` | Disabling a checkout variant preserves pending orders. |
| 43 | Health checks | `infra/deploy/base` | A failed readiness check removes only the affected pool from service. |
| 44 | Staging | `.github/workflows` | A staging transaction reaches only sandbox services. |
| 45 | Parallel API calls | `apps/web/src/features/event-details` | Slow reviews do not delay available showtimes. |
| 46 | Virtual scrolling | `apps/web/src/routes/public` | A long result list keeps a bounded number of mounted cards. |
| 47 | Duplicate requests | `packages/contracts/http` | Two components requesting the same resource share one in-flight read. |
| 48 | Button feedback | `apps/web/src/features/checkout` | A second press while payment is pending submits nothing. |
| 49 | Design tokens | `packages/ui/components` | A token update reaches buyer, host and admin screens. |
| 50 | Color contrast | `tests/e2e` | Both themes maintain readable text and distinguish seat states without color. |
| 51 | Keyboard navigation | `tests/e2e` | A buyer can select seats and reach payment without a mouse. |
| 52 | Reduced motion | `apps/web/src/app` | Reduced motion disables shimmer and animated route changes. |
| 53 | Scroll restoration | `apps/web/src/features/discovery` | Back returns to the same event card and filters. |
| 54 | CSRF protection | `modules/identity/use-cases` | A session-authenticated change without a valid CSRF token is rejected. |
| 55 | Content Security Policy | `tests/e2e` | The browser blocks unapproved scripts while provider checkout still loads. |
| 56 | Server input validation | `apps/api/src/middleware` | An invalid seat list is rejected before the database transaction starts. |
| 57 | Refresh rotation | `modules/identity/adapters` | A consumed refresh credential cannot renew the session. |
| 58 | Upload checks | `apps/web/src/features/host-studio` | An oversized image cannot be published as an event poster. |
| 59 | Single-use reset links | `modules/identity/adapters` | A second submission of the same reset token fails. |
| 60 | HTTPS | `infra/deploy/base` | An insecure mutation is rejected before any booking is written. |
| 61 | Read replicas | `modules/admin/adapters` | A lagging replica cannot decide whether a seat is available. |
| 62 | Exponential backoff | `apps/worker/src/jobs` | Transient failures trigger bounded retries with different delays. |
| 63 | Partitioning | `tests/integration` | Partition pruning works without weakening seat or payment uniqueness. |
| 64 | Backpressure | `infra/deploy/base` | A sold-out release cannot starve in-flight payment callbacks. |
| 65 | React error boundaries | `apps/web/src/features/checkout` | Recovering checkout loads the existing order before retrying. |
| 66 | Dead-letter queue | `packages/platform/queue` | An exhausted job can be replayed without issuing a second ticket. |
| 67 | Uptime alerts | `infra/deploy/staging` | A simulated outage reaches the configured on-call channel. |
| 68 | Load tests | `infra/deploy/staging` | A hot-sale test records latency and verifies seat ownership afterward. |
| 69 | API gateway | `apps/api/src/routes` | Public search and signed webhooks reach the intended route groups. |
| 70 | Independent scaling | `infra/gateway` | The browse pool can scale without restarting checkout workers. |
