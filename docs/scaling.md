# Phase 10 · Staging, load tests and recovery

[Visual report](staging-report.png) · [Interactive report](staging-report.html) · [Thunder Client requests](../tests/thunder/phase10-collection.json) · [Staging environment](../tests/thunder/phase10-local.json) · [Deployment workflow](../.github/workflows/staging.yml)

## 1. Start a separate staging site

Use Docker Desktop in Linux containers mode with Compose v2, Node 22.18 or newer in the supported major versions, and PowerShell in the project root. The initial build downloads Node, PostgreSQL, Redis, Elasticsearch and HAProxy images. Leave several GB of disk space and memory available to Docker. Your port 8001 app may stay running. Run each step separately.

```powershell
git fetch origin
git switch phase-10/scaling
git pull --ff-only origin phase-10/scaling
npm run stage:up
npm run stage:check
npm run stage:status
```

Open [Discover on port 8010](http://127.0.0.1:8010/local/discover/) in a private browser window. Cookies are shared across ports on the same host. Use a separate browser profile for staging to keep your existing dev login. The gateway is the only published service. The stack uses the `ticketmaster-stage` Compose project, a new database and separate volumes. No developer accounts are copied. Register a disposable buyer and search for **Echo Harbor**. Payments use only the local simulator.

The first `stage:up` or `stage:config` writes independent credentials to the ignored `.stage/vars`. Save this file securely with the staging project and keep it out of Git. For a different port set `$env:STAGE_PORT = '8011'` **before the first run**. Update browser and Thunder URLs together. For an existing stack, change only `STAGE_PORT` in `.stage/vars` and rerun `stage:up`. Keep the other values. The deployment does not use your root `.env` for service configuration.

## 2. See routing and independent scaling

The gateway sends public event reads, seat maps and React assets to the browse replicas. The booking replicas serve accounts, orders, host changes and payments. Both run the same Express build with separate pools. Payment workers and search indexers scale independently. Each request can reach a different replica. PostgreSQL owns inventory and sessions. HAProxy uses readiness checks, round-robin selection, bounded queues, connection limits and a per-IP request limit. It does not retry failed writes. Keep the same idempotency key for a retry of the same operation.

```powershell
npm run stage:scale -- browse=3 booking=2 payment=2 indexer=1
npm run stage:status
npm run stage:check
npm run stage:load
Start-Process .\test-results\scaling.html
```

The initial counts are 2, 2, 1, 1. Specify any subset of the four names with integer counts from 1 to 4. This is manual horizontal scaling on one Docker host. The limit matches gateway slots and keeps the database connection budget bounded. API pools allow six connections per replica. Payment workers allow three each and indexers two. At maximum this is 68 connections before maintenance jobs.

The test needs at least six free seats in the first Echo Harbor performance. It creates six synthetic buyers. It releases its holds and cancels unpaid orders on a successful normal run. Use `npm run stage:load -- --confirm-one` for an additional simulated payment, duplicate notification and ticket check. This option permanently sells **one staging seat**. A failed run can leave holds until expiry. Leave a minute between repeated runs to respect rate limits. After changing replicas, allow a few seconds for gateway DNS and health checks to settle.

For a lighter test with two Express listeners in one process, run `npm ci` and `npm run test:scaling` using your existing Phase 9.5 development `TEST_DATABASE_URL`. It creates and removes a dedicated test database, bypasses Redis and Elasticsearch and never contacts the staging site. Both modes replace `test-results/scaling.html` and `test-results/scaling.json`. The committed sample remains in `docs/staging-report.html`.

## 3. Check from Thunder Client

Import the collection and environment at the top. Select **TicketMaster Phase 10 staging**. Clear Thunder cookies for 127.0.0.1 first, or use a fresh cookie jar. These requests are read-only. `npm run stage:check` replays the same ten requests after checking the deployed bundle.

| Requests | Expected outcome |
|---|---|
| 01–02 | Liveness and database readiness return 200. Look for `X-Stage-Pool: transactions`. |
| 03–04 | Both return Echo Harbor. Inspect `X-Stage-Pool`, `X-Stage-Replica` and `X-Search-Cache`. Repeat after indexing completes to see a hit. |
| 05–06 | Read the event and showtimes without signing in. Both return 200. |
| 07–09 | Excessive page size returns 400, guest orders 401 and gateway metrics access 403. |
| 10 | The React site returns 200 through the catalog pool. |

Compare `X-Stage-Release` on application responses with `.stage/active.json`. Replica names can repeat because of other traffic. The load test checks that requests reached all configured API replicas.

## 4. Interpret a measured run

![Staging report with latency, throughput and replica distribution](staging-report.png)

The sample was generated from the [staging workflow measurements](https://github.com/Meet-Jariwala34/TicketMaster/actions/runs/52363418208) for commit `7950593`. Three browse replicas received 88 requests each. Two booking replicas received 67 each. Those totals include login, setup, verification, retries and cleanup. The timed batches include 322 requests, 297 successful responses and 25 expected conflicts. All 208 measured searches hit the cache.

| Workload | Concurrency | Observed client p95 | Target |
|---|---:|---:|---:|
| Event search | 1 | 10.50 ms | 10 ms |
| Event search | 4 | 8.68 ms | 10 ms |
| Event search | 8 | 20.09 ms | 10 ms |
| Seat map | 6 | 25.75 ms | 10 ms |
| Independent holds, three batches | 6 | 11.53–13.90 ms | 100 ms |
| Checkout, three batches | 6 | 11.75–13.94 ms | 100 ms |

Each of five races produced one winner and five seat-unavailable responses. Eighteen retries returned the original orders. The worker issued one ticket despite duplicate simulated capture delivery. The recovery drill restored that ticket in a separate database.

Times include HTTP and JSON decoding. Percentiles are nearest-rank for 2xx responses. With six successes p95 is the slowest of six. A race has only one successful sample. The report flags missed objectives. Unexpected responses, duplicate owners, inconsistent replays or missing replicas fail the test. CI checks correctness independently of timing on shared hardware.

These short closed-loop batches do not establish a capacity ceiling. 100 million daily browsers and 10 million daily booking users average about 1,157 and 116 **users per second** respectively before peak factors and requests per journey. A throughput claim needs a measured request mix, representative catalog size, sustained arrival rates, cold-cache tests, flash-sale traffic, soak tests and multi-host capacity measurements. Start with the high-concurrency search and seat-map timings, then compare server traces with client timings.

## 5. Backup, restore and automatic rollback

```powershell
npm run stage:backup
npm run stage:restore-check
npm run stage:rollback-test
npm run stage:check
npm run stage:stop
```

- **Backups** start with the backup container, repeat every 24 hours while it runs and precede updates of an existing release. The job checks the archive inventory before publishing the dump and rotates complete dumps older than seven days. Archives stay on a separate named volume on the same Docker host.
- **Restore verification** uses a newly created database in the staging cluster. It restores the newest completed dump, checks the schema, Echo Harbor and ticket uniqueness, prints the restored ticket count, then drops only the temporary database. It never overwrites the running database. GitHub Actions checks that its one simulated ticket survived.
- **Deployment** uses `npm run stage:up` again after a change. It builds a new image tag, runs migrations and checks readiness, the catalog, the HTML entry point and the JavaScript bundle. A failed application rollout or scale operation automatically reapplies the previous image and replica counts and verifies them. The drill briefly serves an intentionally broken web image, so run it when staging can be interrupted. Keep the previous image available. A first deployment has no prior release to restore.
- **Stopping** preserves data. If an initial deployment stopped before recording a release, use `npm run stage:status` to inspect it and `npm run stage:stop` to stop its containers. If the staging CLI was forcibly interrupted, confirm no staging command is still running before removing its stale `.stage/operation.lock` file.

Application rollback does not reverse migrations, restore deleted records or revert gateway configuration. Keep migrations backward compatible. Backups here protect the staging database only. A production rollout still needs independent off-host backups, WAL archiving and restore drills, TLS, production credentials, multi-host failover, a live payment provider integration and a validated traffic budget. No public deployment is created by this phase.
