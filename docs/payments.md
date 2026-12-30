# Phase 7 · Payments, webhooks and QR tickets

[Thunder Client collection](../tests/thunder/phase7-collection.json) · [Environment](../tests/thunder/phase7-local.json) · [SQL checks](../db/postgres/inspect-payments.sql) · [Booking design](booking.md)

**Use the local simulator for this walkthrough.** It needs no provider account, card or external payment credentials. The optional Stripe integration accepts test credentials only. Neither mode is for live sales.

## Start in VS Code

Open Docker Desktop. Stop the previous API and booking worker with Ctrl+C in their terminals. Keep the same repository folder, ignored root `.env` and PostgreSQL volume. Use Node.js 22.18+ on the 22.x line or Node.js 24. Run these PowerShell commands one at a time and stop if a command fails.

**Terminal 1** installs the branch and starts Express.

```powershell
git fetch origin
git switch phase-7/payments
git pull --ff-only origin phase-7/payments
npm ci
npm run setup:payments
npm start
```

Setup starts PostgreSQL, adds migration 013 and grants, provisions the restricted payments login, adds the Phase 6 concert if missing and builds React. It fills missing local settings and preserves existing secrets. Keep `TICKET_SIGNING_SECRET` safe and unchanged so issued ticket codes can be reproduced. The API and worker must use the same signing secret. Leave `PAYMENT_API_KEY` and `PAYMENT_WEBHOOK_SECRET` empty for local simulation.

**Terminal 2** runs payment settlement and the Phase 6 expiry task.

```powershell
npm run payment:worker
```

Wait for `payments_ready` with `mode` set to `local`. Keep the worker running. For a one-time drain of currently due work, run `npm run payment:worker -- --once` instead.

With `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001`, open [readiness](http://127.0.0.1:8001/health/ready) and [Echo Harbor](http://127.0.0.1:8001/local/discover/?event=00000000-0000-4000-8000-000000000060). A fresh setup defaults to 3000. Match both links and the Thunder Client base URL to your port. The direct concert link requires only PostgreSQL. Existing Redis and Elasticsearch containers may appear in a Compose orphan warning. Leave them in place.

## Try checkout in the browser

1. At 6 pm, choose C4 and C5 or two other available Floor seats. Keep D1 and E3 free for the API checks. Sign in with a local buyer account, hold the seats and create a pending order.
2. Click **Continue to payment**. Compare the venue, showtime, seats and ₹1,300 total. The original five-minute deadline still applies.
3. Click **Start payment**, then **Simulate decline**. Wait for the error. A failed attempt issues no tickets. While time remains, click **Retry payment**, then **Approve test payment**.
4. Wait for **Your tickets are ready**. Each seat gets its own code. Use **Print or save PDF**. Keep the actual QR codes private. Refresh the page and open **My orders → Details → View tickets**. The same tickets should return.
5. Sign out. The order link should require login. A different buyer cannot read these tickets. Open the same show again to verify the sold seats are unavailable. Check the 9 pm show to see independent inventory.
6. For a recovery check on another order, pause the worker before approval. The API records the event and the page waits. Restart the worker before expiry for confirmation. If the deadline passes first, expect a simulated refund and no tickets.

The local simulator records sales in your development database. Setup preserves those sales. Use different seats for another purchase. For a repeatable test with fresh inventory use `npm run test:payments`.

## Walk through 36 Thunder Client requests

Import [phase7-collection.json](../tests/thunder/phase7-collection.json) and [phase7-local.json](../tests/thunder/phase7-local.json) from `tests/thunder`. Choose **TicketMaster Phase 7 local**, enable the cookie jar and clear old API cookies. Send each request individually and save copied variables before continuing. The default credentials are strictly for this local exercise. Use the request URLs, headers and bodies in the collection directly if imports are restricted.

Complete 08–20 within the hold deadline. Requests 16, 22 and 32 read asynchronous results. Wait for the worker and repeat the GET until the indicated state appears. HTTP 200 on a status lookup alone does not imply a successful payment.

| # | Expected result or variable to save | HTTP |
|---|---|---|
| 01 | API ready | 200 |
| 02 | Save `items[0].id` as `performanceId` and `items[1].id` as `secondPerformanceId` | 200 |
| 03 | Floor D1 and Balcony E3 are free, price version 1 | 200 |
| 04 | Save `csrfToken` | 200 |
| 05 | Guest cannot read tickets | 401 |
| 06 | Create buyer7@example.test. Skip if already registered | 201 |
| 07 | Sign in and **replace** `csrfToken` | 200 |
| 08 | Save `id` as `holdId` | 201 |
| 09 | Save `id` as `orderId`. The total is 105000 paise or ₹1,050 | 201 |
| 10 | No tickets before confirmation | 404 |
| 11–12 | Missing idempotency key and client-supplied amount are rejected | 400 |
| 13 | Save `id` as `attemptId`. Check the order ID, amount and INR currency | 201 |
| 14 | Same key returns the same attempt | 201 |
| 15 | Simulate decline | 202 |
| 16 | Wait for `status = failed` and `orderStatus = pending_payment` | 200 |
| 17 | Replay the original receipt. It retains the original attempt ID and initial status | 201 |
| 18 | Use a fresh key to retry. **Replace** `attemptId` with the new `id` | 201 |
| 19 | Unsigned webhook returns `INVALID_SIGNATURE` | 400 |
| 20–21 | Approve twice. Expect `accepted` true then false for the same event | 202 |
| 22 | Wait for `status = captured` and `orderStatus = confirmed` | 200 |
| 23 | Order is confirmed | 200 |
| 24 | Two distinct tickets. Do not share the returned codes | 200 |
| 25 | Both seats are sold and unavailable | 200 |
| 26 | Another new payment on the confirmed order returns `ORDER_INACTIVE` | 409 |
| 27 | Reserve the same Floor seat at 9 pm. Save `id` as `lateHoldId` | 201 |
| 28 | Save `id` as `lateOrderId` | 201 |
| 29 | Save `id` as `lateAttemptId` | 201 |
| 30 | Cancel the second order before the payment arrives | 200 |
| 31 | Simulate a delayed capture | 202 |
| 32 | Wait for `orderStatus = cancelled`, `status = refunded` and `refundStatus = succeeded` | 200 |
| 33 | The cancelled order has no tickets | 404 |
| 34 | D1 is free at 9 pm | 200 |
| 35–36 | Sign out, then verify ticket access requires login | 204, 401 |

For another run change `attempt` to a unique string, choose unused `floorSeat` and `balconySeat` IDs from 03 and check the Floor seat is also free at the second performance. Skip 06 for an existing account. Use the same idempotency key for a network retry of a single operation.

## Verify the database and automated tests

In the VS Code PostgreSQL extension connect to the development database `ticketing_dev` on 127.0.0.1 port 5432 using the local owner. Run [inspect-payments.sql](../db/postgres/inspect-payments.sql) one SELECT at a time. Change the email for a different account. After a fresh collection run, expect two orders, three attempts, three events, two tickets, a net 105000 paise on the first order and zero on the refunded one. The last two queries should return zero rows on a clean demo.

**Terminal 3** runs isolated tests. They create a temporary PostgreSQL database with restricted API and worker roles.

```powershell
npm run test:payments
npm test
```

The [payment tests](../tests/integration/payments.js) cover simultaneous requests, conflicting event IDs, expired signatures, changed amounts and currency, failures during settlement, duplicate delivery, account isolation, late capture after reassignment and complimentary entry. The Stripe tests use the SDK to verify signed payloads and a fake Checkout service to exercise reconciliation without external calls.

## Payment contract and recovery

All routes start with `/api/v1`. Buyer routes require an authenticated buyer. Browser mutations use the cookie-bound CSRF token. Prices always come from the order.

| Route | Behavior |
|---|---|
| POST `/orders/:orderId/payment` | Send `{}` and an `Idempotency-Key`. Get the original start receipt on replay. One pending attempt per order. Free orders skip charging. |
| GET `/orders/:orderId/payment` | Read the current attempt, order, refund status and any hosted checkout link. |
| POST `/orders/:orderId/payment/simulate` | Local only. Send `attemptId` and `outcome` set to `failed` or `captured`. The server signs and verifies a test event using the order data. |
| POST `/webhooks/local` or `/webhooks/stripe` | Only the selected provider route is mounted. The signature covers the raw body. The maximum timestamp difference is five minutes. |
| GET `/orders/:orderId/tickets` | Owner only. Valid ticket codes are reconstructed and checked against the stored digests. Unissued or foreign tickets return 404. |

The [API](../apps/api/src/routes/commerce/payments.js) stores normalized verified events in the inbox. A successful webhook response acknowledges durable receipt. The [worker](../modules/payments/worker.js) locks one event, rechecks the order, payment reference, amount, currency and seat ownership, then invokes the [settlement transaction](../db/postgres/migrations/013_payments.sql). Confirmation, sale, ledger entry, hold conversion, tickets, receipt job and event completion commit together. The worker rechecks the deadline after lock waits. Late captures are recorded and compensated separately. A queued refund is displayed as pending until confirmed.

Duplicate events leave the original result intact. Conflicting or unmatched proofs are rejected or flagged for review. Hosted provider calls run outside database transactions. Pending sessions are checked about every 15 seconds and failed calls back off. Inspect `payment.review` records for unresolved cases. Preserve payment and signing credentials on restart. Never commit your root `.env`, paste a secret into Thunder Client or share ticket responses.

## Optional Stripe test mode

The local simulator is sufficient for every walkthrough step. To test the hosted integration yourself, use a Stripe test account, its own test API key and a test webhook signing secret. Use [Ticket check-in](admission.md) to scan confirmed tickets. Live charges, production provider configuration and email delivery remain outside the simulator. The receipt outbox records work for a future delivery service.

1. Run local setup first. For local forwarding with an authenticated Stripe CLI in test mode, run the command below. Substitute your API port as needed.

   ```powershell
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to http://127.0.0.1:8001/api/v1/webhooks/stripe
   ```

2. In the ignored server `.env`, set `PAYMENT_MODE=stripe`, `PAYMENT_API_KEY` to the test key beginning with `sk_test_` and `PAYMENT_WEBHOOK_SECRET` to the signing secret printed by that listener. Keep the existing ticket secret. Restart the API and worker. In separate deployments, only the worker needs the Stripe API key and only the API needs the webhook secret.
3. Use a fresh order and choose **Open Stripe Checkout** once the worker creates the session. Use the [official Stripe testing guide](https://docs.stripe.com/testing) for a test card. Only card payments in test mode are supported. A browser redirect alone cannot confirm an order. The worker also retrieves the stored Checkout session to recover missed delivery.
4. Return to `PAYMENT_MODE=local` and restart both processes before running the Thunder Client collection. Let pending provider work finish before switching modes.
