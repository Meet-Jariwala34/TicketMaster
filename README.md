# Ticketing · Project structure

**Phase 17 · Ticket check-in.** [Setup and walkthrough](docs/admission.md) · [Desktop](docs/entry.webp) · [Mobile](docs/entry-mobile.webp) · [Entry confirmed](docs/entry-success.webp) · [Duplicate ticket](docs/entry-duplicate.webp) · [SQL](db/postgres/inspect-admission.sql)

**Phase 16 · Visual design.** [Setup and visual checks](docs/visual-design.md) · [Desktop](docs/visual-design-discover.webp) · [Mobile](docs/visual-design-mobile.webp) · [Dark mode](docs/visual-design-dark.webp)

**Phase 15 · Event thumbnails.** [Setup and verification](docs/thumbnails.md) · [Upload](docs/event-thumbnail.webp) · [Mobile](docs/event-thumbnail-mobile.webp) · [Search](docs/event-public.webp)

**Phase 14 · Platform coupons and host commission.** [Setup and reconciliation](docs/settlements.md) · [Admin desktop](docs/finance-desktop.webp) · [Mobile](docs/finance-mobile.webp) · [Host earnings](docs/host-earnings.webp) · [SQL](db/postgres/inspect-settlements.sql)

**Phase 13.5 · Local checkout and host approval.** [Start both services, approve a host and diagnose waiting payments](docs/payment-recovery.md)

**Phase 13 · Discover and refresh experience.** [Setup and visual checks](docs/design.md) · [Desktop](docs/design-discover.webp) · [Mobile](docs/design-mobile.webp) · [Refresh](docs/design-refresh.webp) · [Skeleton](docs/design-skeleton.webp)

**Phase 12 · Buyer accounts.** [Setup, browser checks, Thunder Client and SQL](docs/account.md) · [Profile](docs/account-profile.png) · [Mobile preferences](docs/account-mobile.png)

**Phase 11 · Performance.** [VS Code walkthrough, timing report and PostgreSQL plans](docs/performance.md)

[Visual review guide](docs/review.md) · [Database explorer preview](docs/database-preview.png)

**Phase 10 · Load tests and staging.** [Setup and recovery walkthrough](docs/scaling.md) · [Measured report](docs/staging-report.png) · [Interactive report](docs/staging-report.html) · [Thunder Client](tests/thunder/phase10-collection.json)

With Docker Desktop running, use `npm run stage:up`, `npm run stage:check` and `npm run stage:load`. Open `test-results/scaling.html` for your results. The isolated staging site uses port 8010 by default.

**Phase 9.5 · Coupons, scheduling and public listings.** [Setup and 15 Thunder Client tests](docs/coupons.md) · [Coupon entry](docs/studio-coupon-entry.png) · [Showtime errors](docs/studio-schedule-errors.png) · [Public listing](docs/studio-public.png)

Run `npm run setup:coupons`, `npm run test:coupons` and `npm start`. Buyers can apply an active admin offer after holding seats. Hosts can check a published event on Discover.

**Phase 9 · Monitoring and security.** [Walkthrough and 16 Thunder Client requests](docs/monitoring.md) · [Desktop](docs/monitoring.png) · [Phone](docs/monitoring-mobile.png) · [SQL checks](db/postgres/inspect-monitoring.sql)

Run `npm run setup:monitoring`, `npm run test:monitoring` and `npm start`. Open the staff workspace and select **Monitoring** after verification. Run `npm run payment:worker` in another terminal to see its heartbeat.

**Phase 8.5 · Host studio.** [Browser and Thunder Client walkthrough](docs/host-studio.md) · [Dashboard](docs/studio-dashboard.png) · [SQL checks](db/postgres/inspect-studio.sql)

Run `npm run setup:host` and `npm start`. Open **Become a host** on Discover to register an organization, design seating, publish verified shows and review bookings. Run `npm run payment:worker` in a second terminal for test purchases.

**Phase 8 · Administration and financial reporting.** [Open the staff walkthrough and 37 Thunder Client requests](docs/admin.md) · [SQL checks](db/postgres/inspect-admin.sql)

Use `npm run setup:admin` and `npm start`, then visit `/local/discover/?admin=1` on your configured local origin. The [review guide](docs/admin.md) includes local access provisioning, screenshots and a ledger reconciliation exercise.

**Phase 7 · Payments, webhooks and QR tickets.** [Run checkout and 36 Thunder Client requests](docs/payments.md) · [SQL checks](db/postgres/inspect-payments.sql)

Use the local simulator or optional Stripe test Checkout to try payments. The worker verifies each order against its seat ownership, issues one ticket per seat and compensates late captures. No live charges are enabled.

**Phase 6 · Seat reservations and pending orders.** [Try the seat picker and 30 Thunder Client requests](docs/reservations.md) · [Desktop](docs/booking.png) · [Phone](docs/booking-mobile.png) · [SQL checks](db/postgres/inspect-booking.sql)

Choose seats, sign in, hold a group, review the total and create or cancel a pending order. PostgreSQL prevents overlapping claims across API instances.

**Phase 5 · Event discovery and search.** [Start the app and try 28 Thunder Client requests](docs/discovery.md) · [Desktop](docs/discovery.png) · [Phone](docs/discovery-mobile.png)

Search by artist, title, host, city, date, category and price. The React preview opens the matching show. Elasticsearch, Redis, the search worker and a PostgreSQL fallback are implemented.

**Phase 4 · Host management and event publishing.** [Run the 27 Thunder Client checks](docs/hosts.md) · [Desktop preview](docs/host-preview.png) · [Mobile preview](docs/host-preview-mobile.png)

Organizers can manage staff, venues, seat maps, drafts and showtimes. Guests can inspect a published show, prices and availability. The local seat preview reads the Express API.

**Phase 3 · Express authentication and authorization.** [Review the 20 session and account requests](docs/auth.md).

[Set up the database](docs/database.md) · [View the booking ERD](docs/erd.svg) · [Browse every table and index](docs/schema.md)

Start with **one repository, one React application, one Express API and separate search and payment workers**. This is a modular monolith. Server modules share a release and can coordinate through local function calls. A seat hold needs a short database transaction. A poster upload, search update or email can finish independently.

## Folder tree

Braces group sibling folders. Each folder under `apps/`, `modules/` and `packages/` has a private `package.json`. Empty folders use `.gitkeep` so the structure survives a Git checkout.

```text
ticketing/
├── apps/                               Processes to build and run
│   ├── web/src/                         React, React Router, Vite and Tailwind CSS
│   │   ├── app/                         Router, providers, layouts and error boundaries
│   │   ├── routes/{public,buyer,host,admin}/
│   │   ├── features/
│   │   │   ├── auth/                    Sign-in, sign-up and reset
│   │   │   ├── discovery/               Search, filters and trending lists
│   │   │   ├── event-details/           Reviews, lineup, venues and showtimes
│   │   │   ├── seat-picker/             Seat map and accessible seat list
│   │   │   ├── checkout/                Hold timer, quote and payment status
│   │   │   ├── my-tickets/              Orders and issued tickets
│   │   │   ├── host-studio/             Event editor, show scheduling and sales
│   │   │   └── admin/                   Moderation, support and reporting
│   │   └── lib/                         HTTP client, query cache and browser helpers
│   ├── api/src/                         Node.js and Express
│   │   ├── middleware/                  Sessions, CSRF, request limits and errors
│   │   └── routes/{browse,auth,commerce,management,webhooks}/
│   └── worker/src/
│       ├── jobs/                        Search indexing, notifications and payment recovery
│       └── schedules/                   Expiry sweeps, reconciliation and recurring work
├── modules/                            Business rules shared by API and worker
│   ├── identity/                        Accounts, credentials, sessions and permissions
│   ├── hosts/                           Organizations, profiles and staff membership
│   ├── catalog/                         Events, venues, performances and pricing
│   ├── discovery/                       Search, public event views and recommendations
│   ├── engagement/                      Reviews, favorites and activity records
│   ├── booking/                         Inventory, holds, orders and ticket issuance
│   ├── payments/                        Payment attempts, webhooks, ledger and refunds
│   └── admin/                           Audited actions, tasks, promotions and reports
├── packages/                           Shared tools with narrow responsibilities
│   ├── contracts/{http,messages}/        Request, response and job schemas
│   ├── ui/{components,tokens}/           Accessible components, colors and spacing
│   └── platform/{config,postgres,redis,queue,telemetry}/
├── db/                                 Versioned database definitions
│   ├── postgres/{migrations,seeds}/      Tables, constraints, indexes, RLS and fixtures
│   ├── mongodb/                         Event and recommendation document indexes
│   ├── elasticsearch/                    Performance search mapping
│   └── cassandra/                        Activity tables, retention and partition keys
├── infra/
│   ├── local/                           Local development services
│   ├── gateway/                         TLS, rate limits, routing and load balancing
│   ├── deploy/{base,staging,production}/
│   ├── monitoring/                      Dashboards, alerts and uptime checks
│   └── backups/                         Backup policy, restore jobs and drills
├── tests/
│   ├── {contracts,integration,e2e,load}/
│   └── README.md                        Acceptance checks by feature number
├── docs/                                 Architecture, database reference and ERD
├── .github/workflows/                  Build, test, release and rollback automation
├── .gitignore
├── package.json                         npm workspace root
└── README.md
```

## Why split the code this way?

| Decision | Benefit | Cost or boundary |
| --- | --- | --- |
| One npm workspace repository, JavaScript ES modules, Node.js 24 LTS as the starting runtime | A single change can update a request schema, its handler, the React form and their tests. npm comes with Node. | Keep packages private. Use import checks in CI so the browser cannot pull in payment code or secrets. |
| Three runnable apps | The web build can go to a CDN. API instances take short requests. Workers can retry slow jobs without keeping a browser waiting. | Jobs can arrive more than once. Make each effect safe to repeat. |
| Eight server modules in one initial backend | A seat and its order can change together in one PostgreSQL transaction. Each team can find the rules for its feature. | Keep table writes inside the owning module. Cross-module workflows call public functions and pass one transaction. |
| Routes and features in React | A route decides which screen to show. Features can appear on several screens, for example the event card on search and favorites. | Route-level authorization improves the interface. The API must check the same permission independently. |
| Separate contracts, UI and platform libraries | The client and API can agree on field names, the UI can share focus states, and all server processes can reuse connection limits. | Only browser-safe HTTP contracts and UI belong in the web bundle. Each database query belongs with its business module. |
| Versioned database and infrastructure folders | Review a new query beside its index, permissions, migration and deployment settings. Reuse base configuration in staging and production. | Keep actual data, database dumps and credentials outside the repo. |
| Local unit tests and shared test suites | Put small rule tests beside the rule. Use the top-level suites when several modules, a real database or a browser must work together. | A mocked repository cannot demonstrate that concurrent buyers compete safely. |

## Why these libraries?

- **React, React Router and Vite** let us reuse event components while loading the host editor and admin tools only on their routes. Add server rendering or prerendering for public event URLs if search indexing and link previews require it.
- **Tailwind CSS** uses the tokens in `packages/ui` for mobile layouts, dark mode, contrast and focus styles. This keeps the buyer checkout and host editor consistent.
- **TanStack Query** shares pending reads between components, cancels obsolete searches and can undo a failed favorite action. Keep selected seats in the UI and confirmed holds on the server.
- **Node.js and Express** support the requested JavaScript stack and handle many simultaneous I/O requests. Keep route handlers short and limit expensive work such as image decoding and concurrent password hashes to preserve response times.
- **Zod and node-postgres (pg)** let the API validate runtime inputs, bind SQL parameters and explicitly control the transaction and row locks used during checkout. Pin a single pool client for the entire transaction.

## Where code goes inside a module

Every module has three folders. Add files when a use case needs them. This proposed split illustrates how booking can grow as payment handling is added.

```text
modules/booking/
├── domain/
│   ├── hold.js                         Allowed state changes, expiry and quantity rules
│   └── hold.test.js                    Unit tests for those rules
├── use-cases/
│   ├── create-hold.js                  All-or-nothing transaction and replay behavior
│   └── confirm-order.js                Checks payment and ownership before issuing
├── adapters/
│   └── postgres-inventory.js           Parameterized SQL, row locks and mapping
├── index.js                            Public functions used by other workspaces
└── package.json
```

- **Domain** holds plain JavaScript rules. Pass the observed database time into expiry checks so tests can control it.
- **Use cases** decide what must happen together. They call the database or payment interfaces supplied by the app.
- **Adapters** translate those calls into SQL, search queries or provider SDK operations. Put a Cloudinary adapter in `catalog` and a provider adapter in `payments`. Promote only genuinely shared client setup to `platform`.
- **Entrypoints** wire the pieces together. Express handles the HTTP exchange. A worker receives a job and invokes the same use case. Neither entrypoint should reproduce the state machine.

In Phase 6 the [seat picker](apps/web/src/features/seat-picker/Booking.jsx) calls the [commerce routes](apps/api/src/routes/commerce/index.js). The [booking module](modules/booking/index.js) passes the authenticated buyer and validated inputs into a short transaction. [PostgreSQL functions](db/postgres/migrations/012_booking.sql) enforce ownership and order transitions beside the inventory they lock. The [integration tests](tests/integration/booking.js) exercise the same flow through two API instances.

## First screen and first release

On a phone, show a location selector and date filters above event cards. Keep filters in the URL. A detail page groups performances by venue and local start time. Let visitors inspect seats before signing in. Preserve their selection across sign-in and recheck it on return. Start the countdown only when the server confirms a hold. Keep the total and checkout action visible without obscuring keyboard focus. Distinguish available, selected and taken seats by label and shape as well as color.

Build in this order. Each step has a concrete test.

1. **Publish and browse.** A host publishes one event with two performances. A guest can find it by city and date. Another host cannot edit it.
2. **Reserve.** Two signed-in users race for the same seat. Exactly one obtains it. The same seat at the second performance remains available.
3. **Pay and issue.** Use a payment sandbox. Retry checkout, replay a webhook, then test a late charge. Check for one order, one valid ticket per sold seat and a verifiable refund path.
4. **Operate.** Exercise host reports, admin audit, alerts, restores and rollback in staging. Test a popular release separately from everyday traffic before splitting any deployment.

## Detailed design

- [Architecture, data model, APIs and capacity estimates](docs/architecture.md)
- [Booking transactions, payment failures and concurrency tests](docs/booking.md)
- [All 70 requested features by number, folder and reason](docs/features.md)
- [An acceptance check for each feature](tests/README.md)

To inspect the workspace names with Node and npm installed, run `npm pkg get name --workspaces` from this directory. Use `npm start` for the API after local setup.
