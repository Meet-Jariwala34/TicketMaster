# Review each phase in VS Code

## Phase 2 · Database

![Database explorer](database-preview.png)

Open [database-explorer.html](database-explorer.html) from your local checkout in a browser. In VS Code, right-click the file, reveal it in your file manager and double-click it. No server or database setup is required for the saved snapshot.

1. Compare A18 at 18:00 and 21:00. The first has an order and ticket, the second remains available.
2. Search for `order_items`, select **Constraints**, then **Open orders**. Check the accepted total against the payment attempt. Amounts are in minor units.
3. Inspect **Indexes** on `tickets`. The unique index covers valid and used tickets.

The snapshot comes from an isolated test run. To refresh it after a schema change, follow [local setup](database.md) and run `npm run db:explore`. The command runs the database tests and writes a new HTML file before the synthetic database is removed. IDs, timestamps and the winner of a seat race can change.

### Inspect live local data

Install the [Microsoft PostgreSQL extension](https://marketplace.visualstudio.com/items?itemName=ms-ossdata.vscode-pgsql) in VS Code. After local setup, connect to `127.0.0.1`, port `5432`, database `ticketing_dev`, username `ticketing_owner` and your local password. Expand **Schemas → ticketing → Tables**. Use this owner only for local development.

Run [inspect.sql](../db/postgres/inspect.sql) one query at a time. A fresh seed has 34 tables and three views excluding migration history, 20 available seats and zero duplicate ticket groups. The test suite creates its own bookings in a separate database. Testing never populates your development orders.

## Phase 3 · API review

Follow the [Thunder Client walkthrough](auth.md) and compare the HTTP results with [the database checks](../db/postgres/inspect-auth.sql).

## Phase 4 · Host and event review

Follow the [27 requests and local preview walkthrough](hosts.md). Compare [the desktop](host-preview.png) and [phone](host-preview-mobile.png) previews with [the live database checks](../db/postgres/inspect-hosts.sql). Change the showtime to see the same physical seats under a different performance ID.

## Phase 5 · Search, favorites and indexing

Follow the [discovery walkthrough](discovery.md) for the React search page, 28 Thunder Client requests, [database checks](../db/postgres/inspect-discovery.sql) and a local latency benchmark. Compare [desktop](discovery.png) and [phone](discovery-mobile.png) layouts.

## Phase 6 · Holds, expiry and pending orders

Follow the [two-buyer walkthrough and 30 Thunder Client requests](reservations.md). Check the [desktop countdown](booking.png) and [phone seat map](booking-mobile.png), then run the [SQL checks](../db/postgres/inspect-booking.sql). Run `npm run test:booking` to reproduce the 100-buyer race against an isolated PostgreSQL database.

## Phase 7 · Checkout and tickets

Use the [payment walkthrough](payments.md) to test a decline, retry, print two QR tickets and simulate a late payment. The [SQL checks](../db/postgres/inspect-payments.sql) show sold seats, deduplicated events and the refund ledger. Run `npm run test:payments` to repeat the checks with temporary inventory.

## Phase 8 · Staff workspace

Follow the [administration walkthrough](admin.md) to verify a staff session, review users, hosts and events, and reconcile a fee with an expense. Inspect the [SQL results](../db/postgres/inspect-admin.sql) alongside the financial dashboard. Run `npm run test:admin` for the restricted-role integration suite and replay of the exported collection.

## Phase 8.5 · Host studio

[Follow the host exercise](host-studio.md) from a pending organization to a verified show and a simulated purchase. Compare the [seat editor](studio-venue.png), [desktop report](studio-event.png) and [phone layout](studio-mobile-event.png) against the [database queries](../db/postgres/inspect-studio.sql). Run `npm run test:host` to check host permissions, booking privacy, refunds and the 17 exported requests.

## Web phases · UI review plan

Include a local start command, route list, desktop and phone screenshots, and a walkthrough for each working flow. Pair visible outcomes with API responses and database checks. Cover loading, empty, error, permission and keyboard states. For seat selection, verify that two browsers cannot both claim the same seat.

## Phase 9 · Monitoring and security

[Open the dashboard and run 16 Thunder Client checks](monitoring.md). Compare [desktop](monitoring.png) and [mobile](monitoring-mobile.png), match a trace ID to the API terminal, inspect worker permissions and simulate an outage locally.

## Phase 10 · Load testing and recovery

[Start isolated staging](scaling.md), inspect the [sample results](staging-report.png), run concurrent seat races and verify a restored backup and application rollback.
