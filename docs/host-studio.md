# Phase 8.5 · Host studio

[Desktop dashboard](studio-dashboard.png) · [Phone dashboard](studio-mobile.png) · [Seating editor](studio-venue.png) · [Event report](studio-event.png) · [Phone report](studio-mobile-event.png)

Use one TicketMaster login to buy tickets and belong to several organizations. Your role belongs to each organization. A new host starts pending. You can prepare a venue, a seating plan and a complete draft before an independent admin verifies the host.

![Host studio after three simulated ticket sales](studio-dashboard.png)

## Start in VS Code

Open Docker Desktop. Stop any previous API and payment worker with Ctrl+C. Keep your existing ignored root `.env` and PostgreSQL volume. From the folder containing `package.json`, run each command separately in PowerShell.

```powershell
git fetch origin
git switch phase-8.5/host-portal
git pull --ff-only origin phase-8.5/host-portal
npm ci
npm run setup:host
npm run test:host
npm start
```

The branch includes Phase 8. Setup starts the local PostgreSQL service, applies migration 015 and runtime grants, prepares test payments and builds React. A fresh setup defaults to 3000. This walkthrough uses your existing `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001`. Match the printed listening address. Check [readiness](http://127.0.0.1:8001/health/ready).

In a second terminal, start the settlement and hold expiry worker.

```powershell
npm run payment:worker
```

Wait for `payments_ready` with `mode` set to `local`. This exercise uses the [Phase 7 simulator](payments.md) and no real charges. Keep the worker running. If discovery uses Elasticsearch, run `npm run search:worker` in another terminal to update search results. The direct ticket link works without it.

## Exercise 1 · Create a host and an event

1. Visit [Discover](http://127.0.0.1:8001/local/discover/) and select **Become a host**, or go straight to [Host studio](http://127.0.0.1:8001/local/discover/?host=1). Use a regular account. For a new fixture choose **Create a TicketMaster account**, enter `organizer85@example.test` and use a disposable password of at least 12 characters. Existing host members can choose **Add another host** from the workspace selector.
2. Enter **Riverside Arts** as an organization and create it. Check the pending badge. Copy the host ID from the verification banner or **Profile**.
3. Open **Venues → Add venue**. Enter Riverside Theatre, 17 River Road, Surat, IN and Asia/Kolkata. Keep the two ten-seat Stalls rows. Select A1 to mark it accessible. Add one ten-seat row and change its section to Balcony. Expect 30 seats and one accessible seat. Save and use **View map** to check it. You may edit venue details before scheduling. Existing seat maps stay fixed. Add another hall for a different layout.
4. Choose **Events → Create event**. Use Midnight in Surat, Concert and a performer name. **Save draft & continue** creates an editable draft. If interrupted, reopen it through **Events**.
5. Schedule a future date from 19:30 to 21:00 in the venue's time zone. Leave the sales window blank to open immediately and close at showtime. Enter 650 for Stalls and 400 for Balcony in INR. The UI takes major currency units and submits exact minor units. Add the showtime. Overlapping hall times are rejected. Use a different slot if repeating the exercise.
6. Publication stays disabled until verification. In a **different browser profile** use the [Phase 8 staff login](admin.md), open **Hosts**, find Riverside Arts and choose **Verify** with a reason. The reviewer cannot belong to the host. Alternatively, for this local Docker fixture only, use a third PowerShell terminal with the ID from step 2.

```powershell
npm run host:verify -- YOUR_HOST_ID
```

7. Return to the host window and use **Refresh** in the header. Check the times and prices before choosing **Publish event** and confirming. Publication locks the draft. The host can now copy the **Open ticket page** link for buyers. Admin moderation and sales pauses remain in the staff workspace.

## Exercise 2 · Reconcile a sale

1. Open the copied ticket link in a separate private browser window and register or sign in as a buyer. Select three available Stalls seats and place a hold.
2. Refresh the event in Host studio. With no other activity, expect 3 held, 0 sold and 27 available. The hold adds no revenue.
3. As the buyer, complete checkout within the hold deadline. Choose **Start payment** and **Approve test payment**. Wait for the three tickets.
4. Refresh the host event and choose **View bookings**. Expect one confirmed order with 3 tickets, 10% sold and ₹1,950 collected. With the default [Phase 14](settlements.md) rate, the host earns ₹1,852.50 after ₹97.50 commission. In **Sales**, select INR and a UTC range including the payment. Check the daily breakdown. Use **Overview** for 14 days of sales and host-wide venue and event counts.
5. For another show of the same event, schedule it before publishing. Inventory is independent per show. The report combines event amounts only within a currency. Gross sales include captured payments. Refunds and chargebacks carry negative signs. Net sales exclude payouts, operating costs and manual platform fees. A compensated late payment appears in the ledger without creating a sold seat.
6. To test roles, have a second account copy its user ID from the initial host registration screen or **Profile**. Add it from **Team**. Refresh in that account after a change. Check that a viewer sees occupancy without money or bookings. Change to finance, check the reports, then remove the member and verify access is gone.

| Organization role | Permissions |
|---|---|
| Owner | Manage profile, team, venues, drafts, publication, sales, bookings and ticket check-in |
| Gate staff | View events and [check in tickets](admission.md) for the organization |
| Editor | Manage venues, drafts and showtimes, view occupancy |
| Finance | Read events, occupancy, sales and redacted booking records |
| Viewer | Read venues, event details and occupancy |

Booking records contain an order ID, status, creation time, quantity, currency and order total. Buyer contact details, payment credentials and ticket codes stay private. The header refresh reads the latest server data. There is no live push subscription. If a login expires, sign in again and reopen the saved draft.

## Exercise 3 · Thunder Client

Import [17 requests](../tests/thunder/phase8.5-collection.json) and [local environment](../tests/thunder/phase8.5-local.json). Activate **TicketMaster Phase 8.5 local**, enable cookies, and clear old Thunder cookies for this origin. Use the organizer credentials from exercise 1. Set `day` to the sale's UTC date. For today run `[DateTime]::UtcNow.ToString('yyyy-MM-dd')`. Keep passwords and tokens out of Git. Use [Phase 4 requests](hosts.md) if you prefer creating the venue and draft through HTTP.

| Requests | What to check | HTTP |
|---|---|---|
| 01–03 | Guest denied. Copy `csrfToken` from 02, then replace it after login in 03. | 401, 200, 200 |
| 04–06 | Copy the matching organization's `id` from 04 as `hostId`. Check membership, verification and totals. | 200 |
| 07–09 | Inspect section counts. Save the published event's `id` from 08 as `eventId`, then the show ID from 09 as `performanceId`. | 200 |
| 10–12 | Check sold, held and available seats, money strings in minor units and the redacted order. Reject an oversized page. | 200, 200, 400 |
| 13–14 | Compare the UTC ledger and owner-only team list. | 200, 200 |
| 15–17 | Sign out, verify the private report is protected and check that the published event remains public. | 204, 401, 200 |

## Exercise 4 · Inspect PostgreSQL

Open [inspect-studio.sql](../db/postgres/inspect-studio.sql) in VS Code. Adjust the example email if you used another account. Run it against the local `ticketing_dev` database as `ticketing_owner`, or pipe the file to Docker.

```powershell
Get-Content -Raw db/postgres/inspect-studio.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

Match organization, event and performance IDs to Thunder. For the three-seat exercise the last query should show 195000 minor units. The inventory and payment queries run separately so a three-seat order contributes its payment once.

## Implementation and automated verification

The [React entry point](../apps/web/src/features/host/Studio.jsx) loads only for `?host=1`. The [management router](../apps/api/src/routes/management/index.js) reuses the Phase 4 host and catalog commands with CSRF protection, validation and versioned writes. New reads below use the same authenticated actor under `/api/v1`.

| GET endpoint | Scope |
|---|---|
| `/hosts/:hostId/overview` | Published event, draft and venue counts for this host |
| `/hosts/:hostId/maps/:mapId` | Saved row sizes and accessible seat numbers for this host |
| `/hosts/:hostId/events/:eventId/report` | Per-show inventory and role-filtered ledger totals |
| `/hosts/:hostId/performances/:performanceId/bookings` | Confirmed and refunded orders for owner or finance, cursor pages of up to 50 |

[Migration 015](../db/postgres/migrations/015_host_studio.sql) checks membership in PostgreSQL and keeps raw payment tables private. Reports use a current database snapshot and aggregate seats separately from payment effects. The [focused tests](../tests/integration/studio.js) use a temporary database and restricted application and payment worker roles. Run `npm test` for the complete suite. The [Chrome test](../tests/e2e/studio.cjs) runs in GitHub Actions with a disposable account and local settlement. Screenshots in this guide show synthetic test data.
