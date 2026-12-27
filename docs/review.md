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

## Phase 3 · API review plan

Deliver a Thunder Client-compatible collection with local environment settings, exact request bodies, expected HTTP status codes and response examples. Check guest access, registration, login, session refresh, denied access to another account, logout and reset-token reuse. Keep test secrets in a local environment. Include a database query to verify each persistent change. These endpoints are pending implementation.

## Web phases · UI review plan

Include a local start command, route list, desktop and phone screenshots, and a walkthrough for each working flow. Pair visible outcomes with API responses and database checks. Cover loading, empty, error, permission and keyboard states. For seat selection, verify that two browsers cannot both claim the same seat.
