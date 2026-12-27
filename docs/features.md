# Feature index · 1–70

[Folder guide](../README.md) · [Architecture](architecture.md) · [Seat and payment rules](booking.md) · [Acceptance checks](../tests/README.md)

This is a plan for the requested features. Numbers match the original list. Each path gives the primary place to start. Several changes also need tests, deployment settings or a matching client or server change. Use Find to jump to a technology or feature.

## Features 1–20

| # | Feature | Primary folder | Implementation and reason |
| ---: | --- | --- | --- |
| 1 | Redis caching | `modules/discovery/adapters` | Cache popular public event views and repeated filters with bounded TTLs, jitter and versioned invalidation. Combine concurrent cache misses to protect the origin. Always recheck inventory in PostgreSQL. |
| 2 | Pagination | `packages/contracts/http` | Define capped page sizes and opaque cursors with a stable sort key. Return a next cursor so clients avoid downloading entire result sets. |
| 3 | Brotli compression | `infra/gateway` | Precompress static JS, CSS and large public text when useful. Negotiate encoding and skip precompressed media or sensitive reflected content. Measure the CPU cost. |
| 4 | Lazy images | `packages/ui/components` | Load below-fold posters lazily with explicit dimensions and responsive sizes. Prioritize the first visible hero image so it appears early. |
| 5 | N+1 queries | `modules/discovery/adapters` | Fetch summaries in one query or bounded batches and precompute repeated aggregates. Test query counts as page size increases. |
| 6 | WebP conversion | `modules/catalog/adapters` | Have Cloudinary transform approved originals into sized WebP or AVIF variants with fallbacks. Avoid making mobile users download original posters. |
| 7 | Search debounce | `apps/web/src/features/discovery` | Start with a 250 ms delay, cancel superseded requests and ignore stale responses. Let Enter run an immediate search. |
| 8 | Server secrets | `packages/platform/config` | Validate server configuration at startup. Use an ignored local .env and inject managed secrets in production. Never expose private keys in a Vite variable or log. |
| 9 | Rate limiting | `infra/gateway` | Limit by route and IP at the edge, then by account and performance at the API. Use distributed counters, 429 responses and sale admission controls to reduce abuse. |
| 10 | Argon2id passwords | `modules/identity/adapters` | Use a maintained Argon2id library with random salts. Benchmark memory and time parameters on deployment hardware, cap parallel hashes and rehash on login when settings change. |
| 11 | Secure cookies | `apps/api/src/middleware` | Use Secure, HttpOnly, host-scoped cookies and a SameSite policy tested with provider redirects. Rotate session identifiers on login and privilege changes. |
| 12 | SQL injection prevention | `packages/platform/postgres` | Expose parameterized execution and transaction helpers. Require bound values in every adapter and allowlist identifiers such as sort columns that cannot be bound. |
| 13 | Role-based access | `modules/identity/domain` | Deny by default. Combine role, resource owner, organization membership and action. Apply checks to each use case, including background actions with limited service permissions. |
| 14 | Automated rollback | `.github/workflows` | Release a canary and revert the application version on sustained error or latency regressions. Use backward-compatible migrations and forward fixes to protect completed sales. |
| 15 | p95 API latency | `infra/monitoring` | Aggregate histogram buckets by route template and status. Track warm hits, cold reads, lock waits and provider time separately so slow requests remain visible. |
| 16 | API timeouts | `apps/api/src/middleware` | Budget total request time and propagate remaining time to downstream calls, SQL statements and lock waits. Reconcile payment timeouts before another attempt. |
| 17 | Backups | `infra/backups` | Encrypt scheduled snapshots and PostgreSQL write-ahead logs for point-in-time recovery. Protect other authoritative stores and media, define recovery targets and verify restores in isolation. |
| 18 | OpenTelemetry | `packages/platform/telemetry` | Initialize tracing before Express and database clients. Propagate trace context through jobs to connect a slow checkout to a query or dependency. Redact sensitive fields. |
| 19 | Integration tests | `tests/integration` | Exercise Express against isolated real database instances and a payment sandbox or stub. Include overlapping seat requests, RLS isolation and duplicate webhook delivery. |
| 20 | Structured logs | `packages/platform/telemetry` | Emit JSON with request, trace, operation and safe resource IDs. Redact cookies, tokens, personal data and payment payloads so production debugging is safe. |

## Features 21–40

| # | Feature | Primary folder | Implementation and reason |
| ---: | --- | --- | --- |
| 21 | Responsive layouts | `apps/web/src/routes` | Use mobile-first Tailwind layouts, responsive poster grids and a list alternative to the seat map. Test narrow widths, zoom and touch targets. |
| 22 | Page transitions | `apps/web/src/app` | Keep navigation immediate and progressively enhance route changes with short transitions. Preserve focus and avoid animating a pending reservation as a success. |
| 23 | Skeleton loaders | `packages/ui/components` | Match placeholder dimensions to the final cards and announce loading once. This keeps screens stable while data arrives. |
| 24 | Empty states | `apps/web/src/features` | Distinguish no results, sold out, no tickets yet and a failed request. Offer the relevant action, such as clearing a filter or selecting another performance. |
| 25 | Optimistic likes | `apps/web/src/features/event-details` | Update a favorite immediately in TanStack Query, undo on failure and reconcile on success. Wait for server confirmation of holds and purchases. |
| 26 | Layout stability | `packages/ui/components` | Reserve poster ratios, font metrics, error space and checkout button width. Track cumulative layout shift on slow devices. |
| 27 | Job queue | `apps/worker/src/jobs` | Publish committed work through a transactional outbox. Process receipts, indexing and media outside the request. Lease jobs in bounded batches and make effects idempotent. |
| 28 | Horizontal scaling | `infra/deploy/base` | Replicate stateless processes and scale with concurrency, queue age and latency. Limit the total connection budget to avoid exhausting the database. |
| 29 | Load balancing | `infra/gateway` | Distribute requests across ready instances and drain in-flight connections on deploy. Keep a single authoritative writer for each performance. |
| 30 | Circuit breakers | `packages/platform` | Give each external dependency a separate error threshold, cooldown and recovery probes. Hide recommendations on failure and leave uncertain payments pending. |
| 31 | Idempotency and payment retries | `modules/booking/use-cases` | Store a buyer-scoped operation key, payload fingerprint and outcome. In payments, reuse the provider key across retries and enforce unique references to prevent duplicate charges. |
| 32 | Stateless servers | `apps/api/src` | Store durable sessions, holds and request outcomes outside process memory. A retry can reach any healthy instance without losing state. |
| 33 | Database indexes | `db/postgres/migrations` | Start with integrity constraints, performance and seat lookup, buyer order history and a partial expiry index. Check query plans and write overhead before adding more. |
| 34 | Page code splitting | `apps/web/src/routes` | Lazy-load route modules. Keep admin charts, host editing tools and the seat picker out of the public landing bundle. |
| 35 | Connection pooling | `packages/platform/postgres` | Use bounded pg pools and connection wait limits. Keep maximum replicas × pool size plus workers below the database budget with recovery headroom. |
| 36 | Dark mode | `packages/ui/tokens` | Use semantic Tailwind theme variables, follow the system preference initially and persist an explicit choice before paint. Test contrast in both themes. |
| 37 | Toasts | `packages/ui/components` | Provide an accessible live region for important transient feedback. Keep payment state, expiry and form errors visible on the page. |
| 38 | Form errors | `apps/web/src/features` | Map stable server errors to labeled inputs, focus the first invalid field and preserve safe input. Use an error summary for longer host forms. |
| 39 | Row-level security | `db/postgres/migrations` | Enable and force RLS on private tables with scoped read and write policies. Set trusted user and organization context transaction-locally. Use non-owner roles without BYPASSRLS and test pooled connection reuse. |
| 40 | Payment webhook signatures | `modules/payments/adapters` | Verify the provider signature over raw bytes and check timestamp tolerance, account and environment. Deduplicate verified events durably before acknowledging receipt. |

## Features 41–60

| # | Feature | Primary folder | Implementation and reason |
| ---: | --- | --- | --- |
| 41 | Error tracking | `packages/platform/telemetry` | Group server exceptions by release, route and trace ID. Add a separate browser-safe reporter in the web app. Scrub private data and alert on new checkout failures. |
| 42 | Feature flags | `packages/platform/config` | Evaluate flags server-side with safe defaults and explicit owners. Allow disabling a failing recommendation feed or new checkout variant while honoring existing paid orders. |
| 43 | Health checks | `apps/api/src/routes` | Separate process liveness from pool-specific readiness. Remove unhealthy instances from routing and restart stalled processes. Do not restart every API when one optional dependency fails. Monitor worker heartbeats too. |
| 44 | Staging | `infra/deploy/staging` | Reuse base manifests with separate databases, queues, media, credentials, domains and sandbox payment callbacks. Seed synthetic customers so tests cannot alter production orders. |
| 45 | Parallel API calls | `apps/web/src/lib` | Fetch independent event details, reviews and performances concurrently with bounded concurrency. Render critical data even if reviews fail. Keep hold, order and payment commands sequential. |
| 46 | Virtual scrolling | `apps/web/src/features/discovery` | Start with pagination. Virtualize measured long lists while preserving focused elements, accessible navigation and a paginated fallback. This bounds DOM size on phones. |
| 47 | Duplicate requests | `apps/web/src/lib` | Share TanStack Query keys and in-flight reads, including filter and viewer scope. Disable duplicate submissions while pending. Enforce write deduplication again on the server. |
| 48 | Button feedback | `packages/ui/components` | Provide pressed, pending and disabled states. Keep a stable label width and announce progress on booking or publish actions so a user knows the click was received. |
| 49 | Design tokens | `packages/ui/tokens` | Define shared color, type, spacing, radius and motion variables for Tailwind. A single change then reaches buyer, host and admin screens consistently. |
| 50 | Color contrast | `packages/ui/tokens` | Target WCAG AA with 4.5 to 1 for normal text and 3 to 1 for large text and relevant control boundaries. Combine seat colors with text, patterns or icons. |
| 51 | Keyboard navigation | `apps/web/src/features/seat-picker` | Use native controls, arrow navigation where appropriate, visible focus and a structured seat list. Test checkout and dialogs from start to finish without a pointer. |
| 52 | Reduced motion | `packages/ui/tokens` | Honor prefers-reduced-motion in CSS and scripted transitions. Replace shimmer and movement with static feedback for users who request it. |
| 53 | Scroll restoration | `apps/web/src/app` | Keep filters and pages in URL state, retain query results and restore scroll or the visible item anchor on Back. Avoid resetting users to the first result. |
| 54 | CSRF protection | `apps/api/src/middleware` | Require session-bound tokens and validate allowed origins for cookie-authenticated changes. Use SameSite as an additional layer. Isolate provider webhooks behind their own signature verification. |
| 55 | Content Security Policy | `infra/gateway` | Start in report-only mode, inventory checkout and media origins, then enforce restrictive script, frame and connection directives. Avoid unrestricted inline scripts. |
| 56 | Server input validation | `packages/contracts/http` | Define runtime schemas, for example with Zod. Parse IDs, amounts, lengths and field allowlists at the API. Apply ownership, availability and price rules in the module. |
| 57 | Refresh rotation | `modules/identity/use-cases` | For short-lived sessions with refresh credentials, store hashed refresh tokens, atomically consume and replace each token, detect reuse and revoke the affected family. Coordinate browser tabs to avoid duplicate renewal. |
| 58 | Upload checks | `modules/catalog/adapters` | Authorize the host, enforce byte and pixel limits, verify file signatures, decode and re-encode allowed image formats and restrict signed Cloudinary uploads. Publish only validated assets. |
| 59 | Single-use reset links | `modules/identity/use-cases` | Use expiring random tokens stored as hashes. Consume once atomically on password change, invalidate old sessions and return neutral request responses to reduce account enumeration. |
| 60 | HTTPS | `infra/gateway` | Enforce TLS, redirect browser HTTP, reject insecure API mutations and enable HSTS after domain checks. Secure upstream connections and trust forwarded headers only from known proxies. |

## Features 61–70

| # | Feature | Primary folder | Implementation and reason |
| ---: | --- | --- | --- |
| 61 | Read replicas | `packages/platform/postgres` | Add replicas when measured reporting or read pressure warrants it. Route lag-tolerant work there with a lag threshold. Use the writer for holds, permission changes and immediate order reads. |
| 62 | Exponential backoff | `packages/platform/queue` | Retry transient failures with capped exponential backoff, jitter, deadlines and attempt limits. Retry writes only with safe replay semantics. This avoids synchronized retry storms. |
| 63 | Partitioning | `db/postgres/migrations` | Use time partitions for large history tables when retention and pruning justify them. Preserve seat and payment uniqueness. Keep global deduplication keys separate if a partition scheme cannot enforce them. |
| 64 | Backpressure | `infra/gateway` | Apply per-performance admission limits, bounded queues and 429 or 503 with Retry-After. Reserve worker and connection capacity for committed orders and provider callbacks. |
| 65 | React error boundaries | `apps/web/src/app` | Add route-level fallbacks with safe recovery. A failed recommendations panel should not break checkout. Recover a payment screen by querying order state before retrying. |
| 66 | Dead-letter queue | `apps/worker/src/jobs` | Move exhausted jobs to restricted storage with attempt count and a redacted failure reason. Alert owners and support audited replay using the original deduplication key. |
| 67 | Uptime alerts | `infra/monitoring` | Run external probes and alert on error rate, latency, queue age and unresolved payments. Route actionable incidents to on-call with a recovery runbook. Test notification delivery. |
| 68 | Load tests | `tests/load` | Use k6 in isolated staging for browsing, cold caches, a single hot sale, duplicate retries and long runs. Measure throughput, p95, p99 and saturation. Check database invariants after load. |
| 69 | API gateway | `infra/gateway` | Use one managed gateway or ingress for TLS, routing, request size limits, throttling and request IDs. Resource permissions and booking decisions remain in Express and its modules. |
| 70 | Independent scaling | `infra/deploy/base` | Deploy browse, commerce, webhook, management and worker pools independently when metrics justify it. Scale each by its bottleneck so indexing or public traffic cannot starve payment completion. |
