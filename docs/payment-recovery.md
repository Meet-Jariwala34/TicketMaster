# Local checkout and host approval

## Start Express and the simulator together

Stop previous local API and payment worker processes with Ctrl+C. Keep Docker Desktop running and keep the existing ignored root .env and database volume. In the project folder run these PowerShell commands.

```powershell
git fetch origin
git switch phase-13.5/payment-recovery
git pull --ff-only origin phase-13.5/payment-recovery
npm ci
npm run setup:design
npm run start:local
```

Setup applies migration 019, refreshes database grants and rebuilds the page. Look for both `listening` and `payments_ready` in local mode. Leave the terminal open. The worker stays quiet when idle. The combined launcher is for local simulated payments only. If running services separately, use `npm start` in one terminal and `npm run payment:worker` in another. Only use one startup method. For Stripe test mode, see [payments](payments.md).

## Approve the host

1. Sign in at [Host studio](http://127.0.0.1:8001/local/discover/?host=1). Register your organization. You can create a venue, draft and showtime while approval is pending.
2. Use an incognito window or another browser profile to open [Staff sign in](http://127.0.0.1:8001/local/discover/?admin=1) from the Discover footer. Use the same port and host as APP_ORIGIN. Choose **Register a buyer account** and register a fresh account such as `staff13@example.test` with a private password of at least 12 characters. The reviewer must be independent of the host.
3. From a second terminal run `npm run admin:grant -- staff13@example.test` once. This local Compose command only accepts an existing active @example.test login. It revokes prior sessions on a new grant.
4. Sign in again as that reviewer and choose **Send code**. Find the newest matching **to** address in `.local-mail/admin-*.json` in VS Code. Enter the eight-digit **token** including any leading zeros within five minutes and choose **Verify code**. Check email instead if SMTP is configured. Keep codes and credentials private.
5. In **Hosts**, search for the organization, verify its name and ID and choose **Verify** on the pending row. Give a reason of at least five characters and select **Confirm verify**. Check that the status changes to **verified**. [Approval screenshot](host-verification.webp)
6. Return to Host studio, click **Refresh**, add a future showtime and prices if needed, then **Publish event**. Leave both optional sales fields blank to sell immediately. Search for the title on [Discover](http://127.0.0.1:8001/local/discover/).

## Check payment and recovery

Use a buyer login. Hold an available seat, create an order, continue to payment, start payment and approve the test payment once. Wait for **Your tickets are ready**. No real money moves. The server reports submitted attempts across refreshes. Only the worker can confirm seats and issue tickets.

If you already submitted payment, **do not pay again**. Reopen the existing order from **My account → My bookings**. With a valid reservation, restarting the worker can still complete it. An expired hold cannot be reclaimed by a late payment. Late captures go through refund handling.

Run `npm run payment:status` in another terminal. This read-only summary covers the local database and contains no customer or payment credentials.

| Field | How to read it |
|---|---|
| mode and sameDatabase | Expect local and true with the standard Compose URLs. A mismatch means you should check the two database destinations in your root .env. |
| lastWorkerSuccessSecondsAgo | A successful worker loop writes a heartbeat about every ten seconds. Null or over 30 seconds indicates a missing or stale signal. Check the worker terminal for retry errors. |
| waitingPayments and oldestPaymentSeconds | A growing backlog with an old heartbeat suggests settlement is stalled. A fresh heartbeat alone cannot confirm a specific order. |
| waitingRefunds and needsReview | Inspect [staff monitoring](monitoring.md) and [the payment SQL checks](../db/postgres/inspect-payments.sql) for unresolved events. |

To reproduce the [offline notice](payment-waiting.webp) on a new test order, start only the API with `npm start` and wait at least 30 seconds after stopping the worker. Submit one test payment and reload checkout. Start `npm run payment:worker` in a second terminal before the timer ends. The page should confirm automatically and show one ticket per seat even after another reload. A one-time job check is available with `npm run payment:worker -- --once`. It processes all currently due local work and exits.

For troubleshooting, share only the status summary and sanitized event names and error codes. Never share .env files, mailbox tokens, QR codes or full connection strings.
