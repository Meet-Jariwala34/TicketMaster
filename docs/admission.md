# Phase 17 · Ticket check-in

[Desktop](entry.webp) · [Mobile](entry-mobile.webp) · [Successful scan](entry-success.webp) · [Duplicate scan](entry-duplicate.webp) · [Read-only SQL](../db/postgres/inspect-admission.sql)

![Host check-in with one of four guests admitted](entry.webp)

## Start in VS Code

Open Docker Desktop and stop the previous API and worker with Ctrl+C. Keep the existing PostgreSQL volume and ignored root `.env`, including `TICKET_SIGNING_SECRET`. Existing signed tickets work with the same key. No new credentials are required.

Run each command in PowerShell from the folder containing `package.json`.

```powershell
git fetch origin
git switch phase-17/admission
git pull --ff-only origin phase-17/admission
npm ci
npm run setup:admission
npm run test:admission
npm run start:local
```

Setup applies migration 022, grants the API access to check-in and builds the frontend. The tests use a disposable database. Leave the last command running for the API and payment worker. Check [readiness](http://127.0.0.1:8001/health/ready). These links assume `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001`. Adjust the links and Thunder Client environment together for a different port.

## Try a booking and check-in

1. Open [Host studio](http://127.0.0.1:8001/local/discover/?host=1) as a verified organization's owner. Follow the [host walkthrough](host-studio.md) if you need a venue or approval.
2. Publish a test event starting **one hour from now** and ending three hours from now, in the venue time zone. Leave both sales fields blank. The default entry window starts two hours before showtime and ends at the scheduled end. A paused or cancelled show blocks entry.
3. Use **Open ticket page** and copy the URL to a private window for a separate buyer session. Buy two seats with the [local payment simulator](payments.md). Keep both tickets open. Each QR admits one seat. Keep the second for Thunder Client.
4. In the host window choose **Events → your event → Ticket check-in** beside the correct showtime. Verify the hall, time and **Entry open**. A new event with just this order should show 0 of 2 checked in.
5. **A successful scan immediately uses the ticket.** Choose one method below. Expect **Entry confirmed**, the seat and time. Attendance should show 1 of 2. Other gates refresh every ten seconds.
6. Select **Next ticket** and present the same screenshot or code again. Expect **Do not admit** and **Already checked in**. The counter stays at 1. Reload the buyer page. The first ticket shows **USED** and the second QR still works.

| Input | How to use it |
| --- | --- |
| Start camera | Allow camera access over HTTPS or on localhost or 127.0.0.1. Show a single QR on another screen. A phone on a LAN generally needs HTTPS. |
| Choose QR image | Save a cropped screenshot of one complete QR including the white border. Choose a PNG, JPEG or WebP up to 5 MB. |
| Full entry code | Under the buyer's QR, expand **Show entry code**. Copy the entire value starting with `tm1.` and select **Check in ticket**. The short ticket ID cannot grant entry. A keyboard-style USB scanner can submit with Enter. |

The browser decodes frames and files locally. Only the ticket code goes to the API. Check-in requires connectivity. If a response is lost, check attendance and retry the same code before letting anyone in. The first request may already have succeeded. There is no offline override or re-entry.

### Delegate a gate

Have a separate account copy its user ID from the Host studio registration screen or Profile. As owner, choose **Team → Gate staff**, enter that ID and select **Add member**. Refresh the staff session. This role can view events and check in guests for any show in that organization. It cannot edit events, see order details or manage finances. Removing membership blocks subsequent scans. Editors, finance members and viewers cannot admit guests.

## Thunder Client

Import [the collection](../tests/thunder/phase17-collection.json) and [local environment](../tests/thunder/phase17-local.json). Select that environment, enable cookies and use disposable owner or gate credentials. Keep credentials and codes private. Clear them after testing.

| Request | Expected result |
| --- | --- |
| 01–02 | Copy `csrfToken` from 01. After signing in, replace it with the token from 02. |
| 03–05 | Set `hostId`, `eventId` and `performanceId` from the corresponding results. Choose the show above. |
| 06 | Verify `state` is `open` and check `admitted` and `total`. |
| 07 | Set `entryCode` to the unused second ticket's full value. HTTP 200 admits the seat and returns its location and `usedAt`. |
| 08–09 | The same ticket returns 409 `ALREADY_ADMITTED`. The summary now shows 2 of 2. |
| 10–11 | Sign out with 204. The unauthenticated summary returns 401. |

GET and POST share `/api/v1/hosts/:hostId/performances/:performanceId/admission`. GET reads attendance. POST accepts only `{"code":"…"}` with a session and CSRF token. Malformed codes return 400. A different show, an altered credential, revocation or a refunded order returns 404. Closed and early gates return 409. Both endpoints share a per-user limit of 120 requests per minute per API instance.

## Check PostgreSQL

Open [inspect-admission.sql](../db/postgres/inspect-admission.sql) in VS Code or pgAdmin against local `ticketing_dev` as `ticketing_owner`. Alternatively run the file from PowerShell.

```powershell
Get-Content -Raw db/postgres/inspect-admission.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

The first result shows totals by showtime. The second lists recent admissions with the operator and seat in UTC. The third should be empty. It flags used tickets without exactly one admission audit record.

[Migration 022](../db/postgres/migrations/022_admission.sql) checks organization membership, showtime and confirmed order, matches the digest saved at issuance and locks the ticket row. The status change and audit write commit together. [Integration tests](../tests/integration/studio.js) send ten concurrent requests for one ticket and expect one success, nine conflicts and one admission record. The [Chrome test](../tests/e2e/studio.cjs) feeds the buyer's rendered QR to a simulated video stream, checks camera shutdown and retries the QR via file and text.

This walkthrough uses test payments. Before running a real event, validate your physical cameras, HTTPS, venue connectivity and peak gate load. The simulator does not move money or pay out hosts.
