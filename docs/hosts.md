# Phase 4 · From host registration to a published show

[Thunder Client collection](../tests/thunder/phase4-collection.json) · [Local environment](../tests/thunder/phase4-local.json) · [SQL checks](../db/postgres/inspect-hosts.sql) · [Phone preview](host-preview-mobile.png)

Create a concert in Surat, schedule it twice, then sign out and inspect what a buyer sees. The same 22 physical seats generate 44 independent inventory rows. A seat belongs to one performance at a time when booking.

![Local preview of the two shows with prices and seat rows](host-preview.png)

## Get the branch in VS Code

Start Docker Desktop. Stop your previous API with Ctrl+C in its terminal. In the repository root, run each command separately. Check that `git status` shows a clean working tree before switching branches.

```powershell
git status
git fetch origin
git switch --track origin/phase-4/host-events
npm ci
npm run setup:local
npm start
```

If you already have the branch, use `git switch phase-4/host-events` and `git pull --ff-only`. After merging the branch, you can use your updated main checkout.

Keep your existing ignored `.env` and PostgreSQL volume. Migrations 009 and 010 add venue ownership, host permissions, schedule checks and publication. The setup helper reruns the grants and preserves Phase 3 credentials and accounts. Leave the API terminal open. On this walkthrough's port the two settings are `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001`. A fresh installation defaults to 3000. Match the environment's `baseUrl` to the printed address.

1. Open [readiness](http://127.0.0.1:8001/health/ready) and check for `{"status":"ready"}`.
2. Open [the seeded event](http://127.0.0.1:8001/local/preview/) and switch showtimes with Tab and Enter. This sample works before you create a host.
3. In a second terminal run `npm test`. The suite creates and drops an isolated PostgreSQL database. Keep that terminal for verification at step 19.

## Run the 27 requests

In Thunder Client import `tests/thunder/phase4-collection.json` under **Collections** and `tests/thunder/phase4-local.json` under **Env**. Activate **TicketMaster Phase 4 local**. Enable cookies and use the same hostname throughout. Clear old local API cookies before starting. Choose a fresh local test email for each run. The password in the sample is for local use only.

**Send one request at a time.** Save the indicated response values in the active environment. Copy values without quotes. Expected errors are intentional. If imports are unavailable in your extension, use the same methods, URLs, raw JSON bodies and headers shown in the collection. All API routes below start with `/api/v1` except the health check.

| # | Request | Expected response and action |
|---|---|---|
| 01 | GET /health/ready | 200, ready |
| 02 | GET /csrf | 200, copy **csrfToken** |
| 03 | POST /users | 201, new organizer account. For an existing account skip this request and use its credentials locally |
| 04 | POST /sessions | 200, **replace csrfToken** with the new value |
| 05 | POST /hosts | 201, pending host. Save **id → hostId** |
| 06 | GET /me/hosts | 200, your role is owner |
| 07 | POST /admin/hosts/{hostId}/verify | 403, an owner cannot approve their own host |
| 08 | POST /hosts/{hostId}/venues | 201, 22 seats. Save **mapId**. The id field identifies the venue |
| 09 | GET /hosts/{hostId}/venues | 200, Hall A has 16 Stalls and 6 Balcony seats |
| 10 | POST /hosts/{hostId}/events | 201, draft version 1. Save **id → eventId** |
| 11 | PATCH /events/{eventId} | 200, new title and version 2 |
| 12 | PATCH /events/{eventId} | 409, STALE_VERSION |
| 13 | GET /events/{eventId} | 404, public endpoint hides the draft even from its owner |
| 14 | POST /events/{eventId}/performances | 400, SECTION_PRICES_REQUIRED. No partial schedule or version change |
| 15 | POST /events/{eventId}/performances | 201, 18:00 show, version 3. Save **id → performanceId** |
| 16 | POST /events/{eventId}/performances | 409, HALL_OCCUPIED |
| 17 | POST /events/{eventId}/performances | 201, 21:00 show, version 4. Keep the earlier performanceId |
| 18 | GET /hosts/{hostId}/events/{eventId} | 200, two draft performances |
| 19 | POST /events/{eventId}/publish | 403, HOST_NOT_VERIFIED. **Pause here** |

In your second PowerShell terminal replace the placeholder with the **hostId from step 05**.

```powershell
npm run host:verify -- YOUR_HOST_ID
```

Wait for `"status":"verified"`. The command uses the local Docker development owner, targets only ticketing_dev and records an audit entry. An actual review uses an independent administrator with a [verified staff session](admin.md) and a reason. The runtime login cannot call the local approval function.

| # | Request | Expected response |
|---|---|---|
| 20 | GET /hosts/{hostId} | 200, verified |
| 21 | POST /events/{eventId}/publish | 200, published at version 5 with two performances |
| 22 | POST /events/{eventId}/publish | 409, EVENT_NOT_DRAFT. No duplicate publication |
| 23 | DELETE /sessions/current | 204, empty body, cookies cleared |
| 24 | GET /events/{eventId} | 200, public concert details |
| 25 | GET /events/{eventId}/performances | 200, both showtimes and prices |
| 26 | GET /performances/{performanceId}/seats | 200, 22 seats, including accessible A1 and A8 |
| 27 | GET /hosts/{hostId}/events/{eventId} | 401, private management requires login |

**Open your event** by replacing YOUR_EVENT_ID with the value from step 10 in this browser address.

```text
http://127.0.0.1:8001/local/preview/?event=YOUR_EVENT_ID
```

Check both showtimes, ₹500 Stalls, ₹750 Balcony, and 22 seats each. The development preview loads the public API without cookies. It groups seats by section and row. It is a read-only diagram, with no physical aisle geometry or checkout. The React storefront and booking flow come later.

**Check the database** in VS Code with the PostgreSQL extension. Connect to `ticketing_dev` at `127.0.0.1:5432` as `ticketing_owner` with your local password. Open [inspect-hosts.sql](../db/postgres/inspect-hosts.sql), select a query and run it against this connection. Change the email in the file if you changed the sample. You can also run the queries at the checkpoints in their comments.

### Recover from common errors

- **401 before logout** — The access cookie lasts 15 minutes. Run 02 and 04 again with the same credentials, saving the token each time. Resume the interrupted step with your saved IDs.
- **403 INVALID_CSRF** — Send 02, update csrfToken and retry. Confirm cookies are enabled and all URLs use 127.0.0.1.
- **409 STALE_VERSION** — Read 18 to see the latest version and performances. Review what changed before retrying a mutation with the current expectedVersion.
- **409 HALL_OCCUPIED** — An existing draft or published performance overlaps the requested interval. Compare the hall and start and end times. A show may start exactly when another ends.
- **HOST_NOT_PENDING** — Verify the host ID in 06 and its status in 20. Approval is one-time.
- **Port occupied** — Check the process before starting another instance. Follow [local setup troubleshooting](auth.md#troubleshooting-local-setup). Keep live cookies, passwords and exported tokens out of Git.

## Permission and data rules

| Actor | Scope |
|---|---|
| Guest | Read verified, published events, public performances and sanitized seat availability |
| Signed-in user | Create a host. The creator is the owner. Their buyer role stays unchanged |
| Viewer or finance member | Read organization venues, events and drafts. Financial reporting is a later phase |
| Editor | Also manage venues, create and edit drafts and add or remove draft performances |
| Owner | Also manage profile and members, archive drafts and publish for a verified host |
| Independent administrator | Verify a pending host with a reason. Membership in that host blocks verification |

An account can belong to multiple hosts. The API derives identity from the session, sets it only for the current PostgreSQL transaction and uses row-level security plus restricted functions. Requests cannot assign themselves a global role or verification status. Missing cross-organization resources return 404. Insufficient permissions within a known organization return 403.

### More routes for manual checks

Use the cookie and X-CSRF-Token for writes. Supply JSON with Content-Type application/json. Lists accept `?limit=10&cursor=...` using the previous response's nextCursor. Omit the cursor for the first page. Limits are 50 items for management and showtimes, 200 for seats. Add `?section=Stalls` to the seats endpoint to filter.

| Method and route | Input or purpose |
|---|---|
| PATCH /hosts/{hostId} | Update bio or logoAssetId. Set the asset to null to clear it |
| GET /hosts/{hostId}/members | Owners see user IDs, display names and scoped roles |
| PUT /hosts/{hostId}/members/{userId} | Use `{"role":"editor"}`, viewer or finance. Use an existing account ID. Owner membership is protected |
| DELETE /hosts/{hostId}/members/{userId} | Remove delegated access from the next request |
| POST /venues/{venueId}/halls | Supply the nested hall object from 08 with another name |
| PATCH /venues/{venueId} | Change the address, name, city, countryCode or timeZone before scheduling |
| GET /hosts/{hostId}/events | List the host's events and versions |
| DELETE /events/{eventId}/performances/{performanceId}?expectedVersion=3 | Cancel a draft performance, free the time slot and advance the event version |
| DELETE /events/{eventId}?expectedVersion=4 | Archive a draft and cancel its draft shows in one transaction |

### Why scheduling uses PostgreSQL

An event is the title. Each performance has its own venue plan, time window, prices and seat inventory. Clients send timestamps with an explicit UTC offset. The API returns instants in UTC and the venue time zone for display. Prices use whole minor units. An INR price of 50000 means ₹500. The currency determines the number of fractional digits.

- Each draft command locks the event and checks its expected version. A second writer sees a conflict when the first writer commits.
- Scheduling locks the physical hall, including across different map versions. PostgreSQL expands row counts and joins each seat to exactly one section price. Invalid plans roll back in full.
- A plan allows up to 100 rows, 200 seats per row and 5,000 seats total. The JSON body limit is 16 KiB. A draft allows 50 active performances. These are initial limits for synchronous creation. Larger imports need background processing.
- Publishing rechecks completeness and the sales window, activates all draft performances, records the audit entry and writes two outbox jobs in one commit. A future sale window keeps seats unavailable until it opens. The search and event page consumers are pending. The direct public endpoints read PostgreSQL immediately.
- An availability response is a snapshot. The booking phase must lock and recheck seat ownership at hold time.

The [integration suite](../tests/integration/hosts.js) tests independent accounts, tenant isolation, revocation, suspension, competing schedulers, simultaneous publication, incomplete inventory and public projections. These local checks do not establish production throughput or latency.
