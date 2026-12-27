# Phase 6 · Seat holds and pending orders

[Desktop preview](booking.png) · [Phone preview](booking-mobile.png) · [Thunder Client collection](../tests/thunder/phase6-collection.json) · [Environment](../tests/thunder/phase6-local.json) · [SQL checks](../db/postgres/inspect-booking.sql)

Pick seats as a guest. Sign in as a buyer to hold the group for up to five minutes, review the price and create a pending order. **This phase ends before payment.** No money moves and no tickets are issued.

![Echo Harbor with three seats held for a buyer](booking.png)

## Start in VS Code

Start Docker Desktop. Stop the previous API with Ctrl+C in its own terminal. In the repository root, use Node.js 22.18+ on the 22.x line or Node.js 24. Run each command in order and stop if a command fails. Skip the Git commands if you already have the latest Phase 6 code.

**Terminal 1** runs setup and the web app.

```powershell
git fetch origin
git switch phase-6/booking
git pull --ff-only origin phase-6/booking
npm ci
npm run setup:booking
npm start
```

Setup starts PostgreSQL, applies migrations through 012, grants the restricted role access, adds Echo Harbor if missing and builds the React app. Keep your existing ignored `.env` and Docker volume. This command leaves the Phase 5 Redis port and Elasticsearch settings alone. Compose may list those containers as orphans because only PostgreSQL is requested. Leave them in place.

**Terminal 2** runs automatic expiry. Keep it open after `expiry_ready`.

```powershell
npm run booking:worker
```

For the existing `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001`, check [readiness](http://127.0.0.1:8001/health/ready) and open [Echo Harbor](http://127.0.0.1:8001/local/discover/?event=00000000-0000-4000-8000-000000000060). A fresh setup defaults to port 3000. Use the same port in both settings, the links and Thunder Client. The local React preview requires a development API on HTTP 127.0.0.1. Run `npm run build:discovery` after changing React code.

The direct event link reads PostgreSQL. To find a newly added event through an existing Elasticsearch index, run the [Phase 5 search worker](discovery.md) with its services online. A search card opens the selected performance.

## Try two buyers

1. Open Echo Harbor in a regular window and a private window. Use different test accounts from the one in Thunder Client. You should see two shows in Surat at 6 pm and 9 pm local time. Each has 60 seats. The date is 60 days after the first setup.
2. In both windows, choose **B4** at 6 pm. In the first window also select **B5** and **B6**. Use **Sign in to reserve** and sign in or choose **Create a buyer account**. Use unique local test emails and passwords of at least 12 characters. Finish signing in on both sides before holding any seats.
3. In the first window, click **Hold seats**. Expect three seats for ₹1,950. Reload the page. The same reservation returns with less time left. The server sets the deadline.
4. In the second window, click **Hold seats**. A conflict should appear. B4, B5 and B6 now show crosses. Try E4 and E5 for ₹800 as in the [phone preview](booking-mobile.png). Switch to 9 pm and check that B4 is available there.
5. In the first window, click **Create pending order**. Check **My orders → Details**. The deadline stays the same. Close the dialog and choose **Cancel order and release seats**. History now says **Cancelled**. Switch back to 6 pm in the second window and refresh to see B4 available.
6. For an expiry test, hold a different seat and create a pending order. Let the countdown finish. Reopen **My orders** and check **Expired**. The other buyer can reclaim the seat even if the worker was offline. Use `npm run booking:worker -- --once` to run cleanup once.

Use Tab and Enter to select seats and Escape to close a dialog. The map refreshes on demand, after conflicts and when changing showtimes. It does not push other buyers’ changes to open tabs. Availability can change between viewing and submitting.

## Walk through 30 Thunder Client requests

Import the [collection](../tests/thunder/phase6-collection.json) and [environment](../tests/thunder/phase6-local.json) from `tests/thunder`. Select **TicketMaster Phase 6 local**, clear old API cookies in Thunder Client and keep its cookie jar enabled. Use the sample credentials only for this local demo. Send requests individually. Save each copied variable before continuing. If your extension restricts imports, use the methods, URLs, headers and bodies in the collection.

**Finish requests 12–23 within five minutes.** Leave A2 and E1 free at both shows before starting. The bracketed HTTP status is the expected result, including deliberate errors.

| # | What to do or verify | HTTP |
|---|---|---|
| 01 | Readiness returns `ready` | 200 |
| 02 | Copy `items[0].id` to `performanceId` and `items[1].id` to `secondPerformanceId` | 200 |
| 03 | Confirm `priceVersion = 1` and both A2 and E1 available | 200 |
| 04 | Copy `csrfToken` to the environment | 200 |
| 05 | Guest hold returns `LOGIN_REQUIRED` | 401 |
| 06 | Register the sample buyer | 201 |
| 07 | Sign in and **replace** `csrfToken` with the new value | 200 |
| 08 | Missing key returns `INVALID_IDEMPOTENCY_KEY` | 400 |
| 09 | Duplicate seat rejected | 400 |
| 10 | Stale version returns `PRICE_CHANGED` | 409 |
| 11 | Buyer-supplied total rejected | 400 |
| 12 | Hold Floor A2 and Balcony E1. Copy `id` to `holdId`. Verify 65000 + 40000 = 105000 paise or ₹1,050 | 201 |
| 13 | Reversed seat order with the same key gives the original ID and deadline | 201 |
| 14 | Changed selection with the same key returns `IDEMPOTENCY_CONFLICT` | 409 |
| 15 | New attempt for held seats returns `SEAT_UNAVAILABLE` | 409 |
| 16 | Live status is `active` | 200 |
| 17–18 | Both seats are unavailable at 6 pm and available at 9 pm | 200 |
| 19 | Create the pending order. Copy `id` to `orderId`. Check `pending_payment` and the original deadline | 201 |
| 20 | Retry checkout. The order ID stays the same | 201 |
| 21–22 | Check history and order details. Expect one order with two items on a fresh account | 200 |
| 23 | Release the hold. Check `released` and `orderStatus = cancelled` | 200 |
| 24 | The order now reads `cancelled` | 200 |
| 25 | Checkout with a new key on the released hold returns `HOLD_INACTIVE` | 409 |
| 26 | Both seats are free again | 200 |
| 27 | Replay the original successful request. Expect its original receipt | 201 |
| 28 | Read the hold again. It stays `released`. A replay cannot renew it | 200 |
| 29 | Sign out | 204 |
| 30 | Private order access now returns `LOGIN_REQUIRED` | 401 |

For a second run, set `attempt` to a new value such as `run2`, repeat 01–04 and skip 06 if the buyer exists. If the hold expired midway, confirm the seats are free, update `attempt` and restart at 12 while signed in. If the session has expired, repeat 04 and 07 first. For `INVALID_CSRF`, fetch a fresh token with 04 using the same cookie jar and hostname.

## Verify in PostgreSQL and in tests

Connect the VS Code PostgreSQL extension to your local `ticketing_dev` database on 127.0.0.1 port 5432 with the development owner. Open [inspect-booking.sql](../db/postgres/inspect-booking.sql). Select and execute one query at a time. Replace the email for a different buyer.

- After 12, queries 1 and 2 show the two unavailable seats and their original quote.
- After 20, queries 3 and 4 show one pending order, two line items, zero tickets and two successful request records on a new account.
- After 23, check for a released hold, a cancelled order and four available seat rows across the two shows. Query 5 should always return zero rows. Query 6 shows the availability changes.

**Terminal 3** runs automated tests against a temporary database on the local PostgreSQL server. These tests never use the demo buyer or the public test seats in your development database.

```powershell
npm run test:booking
npm test
```

The [booking tests](../tests/integration/booking.js) send 100 distinct authenticated buyers to two Express servers sharing PostgreSQL. One obtains the seat and 99 get `SEAT_UNAVAILABLE` after any busy retry. Other checks cover overlapping groups, stale prices, private history, expiry without cleanup and delayed cleanup after reassignment. This race checks correctness. Production throughput and the latency targets still require separate load testing.

## How the booking API works

All paths below use `/api/v1`. Buyer routes require a signed-in account with the buyer role. All mutations also need the cookie-bound `X-CSRF-Token`. Supply a fresh `Idempotency-Key` for each intended POST and keep it on retries.

| Method and path | Purpose |
|---|---|
| GET `/events/:id/performances`, GET `/performances/:id/seats` | Public showtimes and availability with price version |
| POST `/holds` | Send `performanceId`, distinct `seatIds` and `expectedPriceVersion` |
| GET or DELETE `/holds/:id` | Read current state or release the group and cancel a pending order |
| GET `/me/holds?performanceId=…` | Recover active holds for a show. Omit the filter for all shows |
| POST `/orders` | Send `holdId`. One pending order per hold, even with a new key |
| GET `/orders/:id`, GET `/me/orders` | Private details and newest-first history. Both collection routes under `/me` accept `limit` up to 50 and `cursor` |

The [routes](../apps/api/src/routes/commerce/index.js) validate inputs and enforce a local limit of 40 booking mutations per buyer per minute per API instance. The [booking module](../modules/booking/index.js) normalizes seat order and uses the authenticated buyer in one transaction. The [PostgreSQL functions](../db/postgres/migrations/012_booking.sql) lock the buyer for the eight-seat limit per performance, then lock inventory in seat ID order, recheck eligibility and freeze the quote. Fees, tax and discounts default to zero. The hold ends at the earliest of five minutes, sales closing and show start.

A key belongs to one buyer and operation. Successful receipts persist for 24 hours or longer until cleanup. A failure rolls back the claim. Retry a lost response or `503 BOOKING_BUSY` with the same key and payload after the indicated delay. Read live status after a successful replay. For `409 SEAT_UNAVAILABLE` or `409 PRICE_CHANGED`, refresh and confirm a new selection.

The [expiry worker](../apps/worker/src/schedules/expiry.js) checks every five seconds in batches of 100. Availability events are recorded in the outbox for future consumers. The current map reads the primary database. See the [transaction design](booking.md) for the lock sequence and planned payment flow.
