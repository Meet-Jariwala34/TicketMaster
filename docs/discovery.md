# Phase 5 · Discover events

[Thunder Client collection](../tests/thunder/phase5-collection.json) · [Environment](../tests/thunder/phase5-local.json) · [SQL checks](../db/postgres/inspect-discovery.sql) · [Phone preview](discovery-mobile.png)

Search without an account. Try **Mira Sen** in Surat, open **Afterglow**, and compare the prices with the seat map. The React preview uses the public Express API. A separate worker indexes events published in Phase 4.

![Search preview showing six local examples and filters](discovery.png)

## Start in VS Code

Start Docker Desktop. Stop any previous copy of the API with Ctrl+C in its own terminal. Use Node 22.18+ on the 22.x line or Node 24 LTS. In the repository root, check for uncommitted edits before changing branches.

```powershell
git status
git fetch origin
git switch phase-5/discovery
npm ci
npm run setup:discovery
npm start
```

If the branch already exists, run `git pull --ff-only origin phase-5/discovery` after switching and before npm ci. On a merged checkout you can use the updated main branch. Run each command separately and let setup finish before starting the API.

The first setup downloads Elasticsearch and Redis, so allow extra time and a few GB of disk space. It keeps your existing PostgreSQL volume and credentials, adds migration 011, provisions a limited search worker login, loads six demo events, indexes existing listings and builds the React page. Existing Phase 4 users and events stay in place. The local helper fills empty settings in the ignored root .env file. It will reject remote search credentials. No Cloudinary, payment, MongoDB or Cassandra keys are needed.

**Terminal 2** keeps future changes indexed. Leave this running alongside the API.

```powershell
npm run search:worker
```

Wait for `search_ready`. Your existing `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001` work as before. A new setup defaults to port 3000. Adjust the links and Thunder Client baseUrl to match your API.

- [Readiness](http://127.0.0.1:8001/health/ready) should return ready. This checks PostgreSQL. The source and cache fields on the next link check search.
- [Public search JSON](http://127.0.0.1:8001/api/v1/events?q=afterglow) should show one matching demo event. Refresh immediately and look for `"source":"elasticsearch"` and `"cache":"hit"`.
- [Visual search](http://127.0.0.1:8001/local/discover/) opens the React and Tailwind preview. The preview is enabled only on a development API with an HTTP 127.0.0.1 origin.

On subsequent starts with an intact index, start the existing Docker services and run the two server commands. You can also rerun setup. Rebuild the frontend with `npm run build:discovery` after changing the web source.

```powershell
docker compose --env-file .env -f infra/local/postgres.compose.yml -f infra/local/discovery.compose.yml up -d --wait
```

## Visual checks

1. Enter **Mira Sen**. The result is Afterglow. The search waits 300 ms after typing in either text field and cancels superseded requests.
2. Enter **Surat** and choose **Concerts**. Open **Filters**, set the maximum to **499** rupees and check the empty state. Change it to **500** to see the event again.
3. Select **View show**. The [seat picker](reservations.md) opens the matching performance. Check ₹500 and ₹750, then use Back to return to your filters.
4. Clear filters, compare **Trending** with **Soonest**, switch themes and try **Load more events**. Resize to phone width. Tab and Enter work on the event cards.
5. To test background indexing, publish another uniquely named event using the [Phase 4 walkthrough](hosts.md). Switch back to the Phase 5 Thunder Client environment afterward. Wait for a successful search_batch in Terminal 2 and search for its title. The direct event endpoint reads the committed row immediately.

The illustrated covers are category artwork for local review. The original Phase 4 seat view remains at `/local/preview/`. The React app now supports holds and pending orders.

## Walk through 28 requests

Import `tests/thunder/phase5-collection.json` and `tests/thunder/phase5-local.json`. Select **TicketMaster Phase 5 local**, enable the cookie jar and clear old API cookies. Use one hostname throughout. Send requests individually. A 400 or 401 marked below is a successful rejection. Work from the URL and body in the JSON if your extension edition restricts importing.

| Step | Action | Expected result |
|---|---|---|
| 01 | Readiness | 200, ready |
| 02 | Trending | 200, up to six events without login |
| 03 | Search Afterglow by title and host | 200. Save **items[0].id → eventId** and **items[0].date → localDate**. Use the venue-local date string |
| 04 | Repeat 03 immediately | 200, Redis hit. If you spent time copying IDs, send 04 twice |
| 05 | Search artist prefixes | 200, Mira Sen |
| 06 | Filter by host and city | 200, Afterglow and Blue Hour |
| 07 | Match venue-local date | 200, Afterglow |
| 08 | Match exactly ₹750 | 200, priceMinor 75000 |
| 09 | Search ₹600–₹650 | 200, empty. Neither of the two actual tiers falls in that range |
| 10 | First two Daylight listings | 200. Save **nextCursor → cursor** and send 11 within 75 seconds |
| 11 | Continue the same search | 200, different IDs. Keep the cursor from 10 |
| 12 | Change sort while reusing cursor | 400, INVALID_CURSOR |
| 13–15 | Invalid date, reversed prices, excessive limit | 400, INVALID_INPUT with field details |
| 16 | Look up the private Central Preview draft | 200, no results |
| 17 | Read details by eventId | 200, published listing |
| 18 | Read private favorites as a guest | 401, LOGIN_REQUIRED |
| 19 | Start session protection | 200. Save **csrfToken** |
| 20 | Register the sample fan | 201. Use a fresh .test email on repeat runs or skip this request for an existing account |
| 21 | Sign in | 200. **Replace csrfToken** with the new value |
| 22 | PUT favorite | 200, saved. Watch Terminal 2 acknowledge a job |
| 23 | Repeat PUT | 200, still one favorite and no additional job |
| 24 | GET favorites | 200, one event for the fresh fan |
| 25 | DELETE favorite | 200, saved is false. One more job |
| 26 | GET favorites | 200, empty for the fresh fan |
| 27 | Log out | 204, no body |
| 28 | Search again | 200, no login required |

Keep tokens, session cookies and your populated environment private. For an outdated CSRF token, repeat 19 and copy its response. For an expired session repeat 19 and 21.

## Inspect and measure

In VS Code use the PostgreSQL extension with the local development owner and `ticketing_dev` on 127.0.0.1 port 5432. Open [inspect-discovery.sql](../db/postgres/inspect-discovery.sql) and run one selected query at a time. Confirm six demo titles across three cities, two prices per show, no pending search jobs after the worker settles, and one saved item after 23. The separate event_pages destination is reserved for a future consumer.

Run these in **Terminal 3**. The regular suite uses temporary PostgreSQL data. The service suite additionally uses a randomly named loopback Elasticsearch index and isolated Redis keys. It removes the test index afterward. Neither test suite edits your development events.

```powershell
npm test
npm run test:discovery
npm run bench:search
```

The benchmark warms the public API five times and measures 100 sequential loopback reads of six trending cards. Check the source counts before comparing numbers. Two development runs with 100 Redis hits each measured p50 of 8.63 and 7.78 ms and p95 of 15.75 and 27.46 ms. The 10 ms p95 target remains open. This small sample includes HTTP and response parsing. It cannot establish daily capacity or production latency. The local limiter allows 300 search requests per IP per minute. Wait a minute between repeated batches if you see 429.

### Recovery

**Redis port already allocated** — Keep the other service running. Choose an unused host port such as 6380. In the ignored root `.env`, update the existing REDIS_URL and add LOCAL_REDIS_PORT if missing. Use one line per setting.

```dotenv
LOCAL_REDIS_PORT=6380
REDIS_URL=redis://127.0.0.1:6380
```

Docker keeps 6379 inside the container. The API, worker and service tests use the selected host port. Rerun `npm run setup:discovery` and wait for it to succeed before starting the API. A failed Compose startup also prevents migrations and grants from running.

- **Ready, but source is postgres** — PostgreSQL is serving a fallback. Check Docker Desktop, then open [local cluster health](http://127.0.0.1:9200/_cluster/health). Restart the worker and run `npm run search:reindex` after recovering a missing index.
- **Cache bypass** — Continuation pages skip caching. If repeated first pages bypass Redis, check that the selected Redis port is available and Redis is healthy.
- **410 CURSOR_EXPIRED** — Repeat 10. Continue with exactly the same filters, sort and page size. An interrupted Elasticsearch continuation can return 503. Restart from page one if necessary.
- **Elasticsearch fails to start** — Inspect its Docker logs and the resources available to Docker Desktop. Ensure ports 5432, your Redis host port and 9200 are free for this Compose project. The local Redis and Elasticsearch containers have no authentication and bind to loopback. Do not expose them on a public interface.
- **404 on the visual page** — Check `APP_ORIGIN`, restart the current branch's API and run `npm run build:discovery`. The Vite build uses no server .env file.

Stop both Node processes with Ctrl+C in their terminals. Run the following command to stop the local containers while preserving their volumes.

```powershell
docker compose --env-file .env -f infra/local/postgres.compose.yml -f infra/local/discovery.compose.yml stop
```

## API and implementation notes

**GET /api/v1/events** accepts optional filters. The response contains items, nextCursor, source and cache. Search terms are case-insensitive word prefixes. Multiple terms all need to match. Date, currency, city and price must match a single performance. The card shows the earliest matching show and its lowest matching tier. Availability can change before booking.

| Parameter | Meaning |
|---|---|
| q | Up to eight words across title, performers and host |
| host, hostId | Host name prefixes or exact UUID |
| city, category | Case-insensitive exact filters |
| date | YYYY-MM-DD in the venue time zone |
| currency | Three-letter currency. A price bound defaults to INR |
| minPriceMinor, maxPriceMinor | Inclusive whole minor units. ₹500 is 50000 |
| sort | soonest by default for the API. The preview initially requests trending |
| limit, cursor | 1–50 events, default 12. Omit the cursor to begin |

**GET /api/v1/me/favorites** takes limit and an optional UUID cursor. **PUT** and **DELETE /api/v1/me/favorites/{eventId}** require session cookies and X-CSRF-Token. The account comes from the session. Only actual changes enqueue an update. Favorite details stay private.

- [The mapping](../db/elasticsearch/events-v2.json) groups nested performance documents under their event ID. This keeps each event on one page and prevents combining a date from one city with a price from another. Elasticsearch uses a point-in-time snapshot and search_after. The signed cursor binds the query and limit for 75 seconds. PostgreSQL fallback uses a keyset cursor and can reflect concurrent changes.
- **Trending** ranks by distinct accounts with a current favorite created in the last seven days. Ties use the earliest matching performance and event ID. The worker reconciles hourly to age out old favorites. These ranking choices are initial product defaults. Re-indexing the full catalog hourly is intended for development. Production needs incremental updates and load testing.
- [The worker](../apps/worker/src/jobs/search.js) claims only search jobs with a 60-second lease and SKIP LOCKED. It reads the current public projection after obtaining a monotonic revision, writes a bulk update and waits for index refresh. Version checks and tombstones protect against stale updates. Failures back off exponentially and move to dead_at after six failed attempts. Reindexing restores the projection but preserves dead-letter history.
- **Redis** stores shared first pages for 12–16 seconds. The worker changes a generation key after a successful index update. A visibility check verifies the displayed performance IDs against PostgreSQL on every cache hit. A withdrawn event disappears even before reindexing. Listing text and ranking can lag. Queries in progress share identical misses. Public search still depends on PostgreSQL.
- **Degraded operation** caps concurrent fallback queries at four per API process. Three consecutive index failures pause index requests for five seconds. The SQL fallback can scan the eligible catalog. The 100M-user target requires additional capacity testing and admission controls.
- **Deployment boundaries** keep DATABASE_URL restricted to the API and SEARCH_DATABASE_URL restricted to the worker. Run the migration and grant commands with a separate owner. For a managed installation set DB_SEARCH_ROLE and use `node --env-file-if-exists=.env db/postgres/cli.js grant-search`. Supply separate read and write Elasticsearch keys and use TLS. Local Compose settings and demo data are development-only.
