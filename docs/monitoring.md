# Phase 9 · Monitoring, security and automated tests

Follow one search from Thunder Client to a graph of request times, then check how the API reacts to an outage. This branch includes the Phase 8 staff workspace and Phase 8.5 host portal.

[Desktop screenshot](monitoring.png) · [Phone screenshot](monitoring-mobile.png) · [Thunder collection](../tests/thunder/phase9-collection.json) · [Environment](../tests/thunder/phase9-local.json) · [SQL checks](../db/postgres/inspect-monitoring.sql)

## 1. Start in VS Code

Stop the previous API and workers with Ctrl+C. Keep Docker Desktop running, keep your ignored root `.env` and keep the PostgreSQL volume. Run each command from the project folder in PowerShell. If a command fails, fix that step before continuing.

```powershell
git fetch origin
git switch phase-9/observability
git pull --ff-only origin phase-9/observability
npm ci
npm run setup:monitoring
npm run test:monitoring
npm start
```

Setup applies migration 016, updates grants, seeds local fixtures and builds React. Only PostgreSQL is required. The test suite creates a temporary database on the local cluster configured by `TEST_DATABASE_URL` and removes it afterward. It leaves your development dashboard empty until you make requests.

For port 8001 use `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001` together. New installs default to 3000. Use the same host and port in the browser and Thunder. Check [readiness](http://127.0.0.1:8001/health/ready) for `ready`.

In a second terminal run the probe once, then start the payment worker in local simulation mode with your existing `PAYMENT_MODE=local`.

```powershell
npm run monitor -- --once
npm run payment:worker
```

## 2. Inspect the dashboard

1. Open the [staff workspace](http://127.0.0.1:8001/local/discover/?admin=1). Use your Phase 8 admin. If you need a new account, choose **Register a buyer account**, create `ops9@example.test` with a disposable password of at least 12 characters, then run `npm run admin:grant -- ops9@example.test` in another terminal. This local operator command revokes the account's old sessions.
2. Sign in, choose **Send code** and open the newest `.local-mail/admin-*.json` for that account. Enter its eight-digit `token` including any leading zeros. With SMTP configured, use your inbox. Choose **Verify code** and then **Monitoring**. Buyers, hosts, support and finance staff without the admin role cannot access this page. The code expires after five minutes. Elevated access lasts at most ten minutes and ends on session rotation.
3. Open [Discover](http://127.0.0.1:8001/local/discover/) in another tab, search twice and return. Filter routes by `/events`. Look for a cache hit, miss or bypass. Without Redis, bypass is normal. Use **Pause updates**, **Refresh** and **Resume**. Try a phone width and dark mode.
4. Watch the payment heartbeat reset every ten seconds or so. If you stop that worker for over 45 seconds its last success turns amber. Restart it to see recovery. With the optional search service disabled, expect **No heartbeat** and possibly pending search jobs. To process those jobs, use [Phase 5 setup](discovery.md) and run `npm run search:worker`.
5. Run the collection below. The synthetic host incident appears under **Recent incidents**. Find its trace ID in the API terminal to match the sanitized browser report to the request.

![Service health with synthetic test traffic](monitoring.png)

The screenshots use disposable fixtures, an in-memory trace exporter, paused host registration and deliberately generated failures. Your default registration is open and trace export is off.

## 3. Replay 16 Thunder Client requests

Import both JSON files linked above, activate **TicketMaster Phase 9 local**, enable the cookie jar and clear old cookies for this origin in Thunder. Set `email` and `password` locally for an existing admin. The template uses `staff8@example.test`. Keep your credentials out of Git. Run the requests in order. Thunder and your browser have separate sessions and codes.

| Requests | What to do | Expected HTTP status |
|---|---|---|
| 01–03 | Check live, ready and guest denial. | 200, 200, 401 |
| 04–05 | Save the response `csrfToken` after 04. Replace it after login in 05. | 200, 200 |
| 06–08 | Confirm access is locked. Send a code in 07. Save the newest token for this account as `code` before 08. | 403, 202, 200 |
| 09–10 | Compare a valid search with a page size above 50. Copy `X-Trace-Id` from the response headers and find it in the API terminal. | 200, 400 |
| 11–12 | Reject arbitrary text, then accept a synthetic report containing just the screen name. | 400, 204 |
| 13 | Inspect `summary`, `routes`, `workers`, `queues` and `errors`. Look for `RENDER_FAILED` on the host screen. | 200 |
| 14–16 | Replace `csrfToken` after refresh in 14. Confirm the new session requires verification again, then sign out. | 200, 403, 204 |

A 403 on 07 usually means the account needs the admin role or the CSRF value is stale. Check the response error. If you grant the role, start a fresh session from 04. Browser reports require CSRF and are limited to 15 requests per minute per IP per API process. Treat these reports as unverified client signals.

## 4. Check the database and recovery

Open [inspect-monitoring.sql](../db/postgres/inspect-monitoring.sql) in your local PostgreSQL query editor connected to `ticketing_dev` as the local owner. Or run this in PowerShell from the repo root.

```powershell
Get-Content db/postgres/inspect-monitoring.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

Compare the aggregate with the dashboard. The four privilege checks should read **false, false, false, true**. The API can call the checked function. Each worker can write only its own heartbeat. A group timestamp proves at least one worker completed a loop. A trace reference on a payment receipt may be unsampled. The trace reference stays outside the payment evidence used for duplicate detection.

For a local outage drill, first leave `ALERT_WEBHOOK_URL` blank and confirm the watcher targets only your local API. Run `npm run monitor` in a third terminal. Stop the **API only** with Ctrl+C. Wait for three failed checks about 15 seconds apart and look for `unavailable`. Run `npm start` again. Look for one `recovered` event. The watcher retries failed deliveries while the condition persists. A one-shot probe exits nonzero on failure. The integration suite simulates database failure without disconnecting your development database.

## 5. Read the numbers and configure optional integrations

- **Latency** covers server handling until response completion. The dashboard uses the last five minutes, capped at the latest 4,096 API calls on one process. It sorts successful 2xx times and takes the value at rank `ceil(0.95 × successes)` for p95. Rejections, failures and aborted requests remain visible in counts. Static files, probes, scrapes and dashboard polling are excluded. The latest 30 incidents and this window reset at restart. Compare individual routes, since password hashing makes login a very different workload from cached search.
- **Metrics** are disabled by default. Generate an independent secret locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Add it as `METRICS_TOKEN` in the ignored root `.env` and restart the API. With the setting absent, `GET /metrics` returns 404. With it set, missing or wrong credentials return 401. To check locally without pasting the token into command history, run the following from the project root.

```powershell
node --env-file=.env --input-type=module -e "const r=await fetch(process.env.APP_ORIGIN+'/metrics',{headers:{authorization:'Bearer '+process.env.METRICS_TOKEN}});console.log(r.status,(await r.text()).split('\n').filter(x=>x.startsWith('ticketing_database_up ')))"
```

- **Prometheus** can scrape each instance with [the local configuration](../infra/monitoring/prometheus.yml). Place only the token in the ignored `infra/monitoring/metrics.token`, protect it with filesystem permissions and match the target port. Use private HTTPS targets outside loopback. Aggregate request histograms across replicas before calculating percentiles. For shared queue gauges take the maximum across replicas to avoid double counting. [Alert rules](../infra/monitoring/alerts.yml) cover availability, server errors, warm search over 10 ms, holds over 100 ms, stale payment workers, queue delay and manual review. These thresholds are objectives. Phase 10 measures capacity. Configure Alertmanager separately for rule notifications.
- **Tracing** uses `OTEL_EXPORTER_OTLP_ENDPOINT` as a trusted collector base URL on the API and payment worker. The exporter appends `/v1/traces`. `OTEL_SAMPLE_RATE` defaults to 0.1. Use 1 only for small local tests. Spans cover HTTP, search, PostgreSQL acquisition and transactions, and payment settlement. Incoming public trace headers cannot choose the internal trace ID. Logs omit raw URLs, bodies, cookies and payment evidence. Set `APP_RELEASE` to a short build identifier.
- **Uptime** can run independently from the API. Set `MONITOR_ORIGIN` and optionally a private HTTPS `ALERT_WEBHOOK_URL` that accepts JSON with `event`, `service` and `at`. No provider is configured by default. An external watcher should receive only its own settings. Use a separate machine to detect host failure.
- **Host registration** can be paused by setting `HOST_REGISTRATION_ENABLED=false` on all API instances and restarting them. Only self-service host creation returns 503 with `REGISTRATION_PAUSED`. Existing hosts and purchases remain available. Set true and restart to reopen.
- **Production transport** requires an HTTPS origin and a single trusted same-host proxy that overwrites forwarded protocol and client IP headers. The API listens on loopback. Keep probes private and restrict metrics access. Keep secrets out of client builds.

If readiness fails while liveness works, check PostgreSQL access, migrations and connection pool pressure. For stale queues, check worker credentials, dependency availability and worker logs before restarting. Reconcile payment reviews against the payment provider before retrying anything. Never resubmit a charge based on a dashboard count.

## 6. Automated verification

Run `npm test` for all phases. [GitHub Actions](../.github/workflows/admin-review.yml) also checks production dependencies, validates Prometheus syntax, runs the SQL walkthrough against PostgreSQL 17 and opens the staff, host and monitoring screens in Chrome. The browser screenshots are available in the workflow artifact. The automated tests use a local collector and webhook receiver. They do not contact a live payment or alert provider.
