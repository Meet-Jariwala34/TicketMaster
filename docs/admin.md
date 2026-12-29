# Phase 8 · Administration and financial reporting

Use this guide to match a browser action to an HTTP response and its PostgreSQL rows. All examples use synthetic accounts on the local Docker database. The full exercise uses a new host so earlier sales cannot affect its totals.

## 1. Start the branch

Stop the previous API with Ctrl+C. Keep the existing ignored `.env` and Docker volume. Run these commands from the folder containing `package.json` in VS Code PowerShell.

```powershell
git fetch origin
git switch phase-8/admin
git pull --ff-only origin phase-8/admin
npm ci
npm run setup:admin
npm run test:admin
npm start
```

Git can create a tracking branch automatically on the first switch. If there are multiple matching remotes, use `git switch --track origin/phase-8/admin` once. Keep any local edits safe if Git stops the switch.

Setup applies migration 014, refreshes restricted grants and builds the web client. It reuses the Phase 7 database setup. No extra Redis or Elasticsearch port is required. The integration test creates and removes a separate database via `TEST_DATABASE_URL`. Use `npm test` for all phases. Neither test populates your development dashboard.

Use [readiness](http://127.0.0.1:8001/health/ready) and the [staff workspace](http://127.0.0.1:8001/local/discover/?admin=1). For an existing port of 8001 keep `PORT=8001` and `APP_ORIGIN=http://127.0.0.1:8001` together. A fresh setup defaults to 3000. Match the browser and Thunder base URL to the listening port. Use 127.0.0.1 consistently for cookies. If the port is already in use, check the running API before starting a second copy.

## 2. Try the browser

1. Select **Register a buyer account**. Create `review8@example.test` with a disposable password at least 12 characters long. Use a separate account for Thunder below. Registration only grants buyer access.
2. Leave the API running. Open a second PowerShell terminal in the same project folder and run the following command.

```powershell
npm run admin:grant -- review8@example.test
```

3. Select **Back to sign in**, sign in and choose **Send code**. Open the newest `.local-mail/admin-*.json` addressed to that account in VS Code. Copy its eight-digit `token` into **One-time code**, preserving leading zeros. Choose **Verify code**. If SMTP is configured, check that mailbox instead. Keep tokens and `.env` private.
4. In **Finances**, choose a UTC range that includes your Phase 7 payments. Select INR and click **Apply**. A fresh database shows an empty state. A captured payment contributes to sales. Under [Phase 14](settlements.md), commission, coupons, additional fees, expenses and adjustments determine profit.
5. Open **Tasks**, create a task, mark it complete and find `tasks.done` in **Audit log**. Try searching a user by exact email, switching theme, keyboard navigation and a phone viewport. On a phone, expand any ledger day to see the itemized totals.
6. After the Thunder walkthrough, filter **Finances** by its new host ID and UTC day. Expect ₹75 of recorded profit and ₹0 net ticket sales. Search **Events** for Weekend Live 2. The draft is at version 2. The planned offer appears under **Offers**.

The code expires in five minutes, after five failed attempts or when replaced. Verification lasts up to ten minutes and ends at access expiry or rotation. Request a fresh code when prompted. A browser and Thunder have separate cookie jars and verification codes.

## 3. Run the Thunder Client collection

Import [the collection](../tests/thunder/phase8-collection.json) and [the local environment](../tests/thunder/phase8-local.json). Select **TicketMaster Phase 8 local** and enable cookies. Clear old Thunder cookies for this local origin first. Set `password` in your local environment to a new disposable password of 12–128 characters. Set `day` to today's UTC date using `[DateTime]::UtcNow.ToString('yyyy-MM-dd')`. Leave the UUID request keys unchanged on the first run.

Run in order. Each request has an expected status assertion. Copy response values into the selected environment as indicated. The collection uses manual variables so you can see each boundary.

| Requests | Action | Expected result |
|---|---|---|
| 01–03 | Check readiness and guest denial. Save `csrfToken` from 03. | 200, 401, 200 |
| 04–06 | Register `staff8@example.test`. Replace `csrfToken` from 05. Try sending a code as a buyer. | 201, 200, 403 |
| Pause after 06 | In the second terminal run `npm run admin:grant -- staff8@example.test` once. | The original session is revoked. |
| 07–10 | Reauthenticate. Replace `csrfToken` from 08. Check roles and try the user directory. | 401, 200, 200, 403 with `STEP_UP_REQUIRED` |
| 11–13 | Request a code. Save the new mailbox token for this account as `code`. Verify it twice. | 202, 200, 403 with `INVALID_CODE` |
| 14–18 | Read a page, attempt to inject a role, create a buyer, suspend and restore. Save `id` from 16 as `buyerId`. | 200, 400, 201, 200, 200 |
| 19–21 | Save `id` from 19 as `hostId`. Verify the host twice. | 201, 200, 409 |
| 22–24 | Save `id` from 22 as `eventId`. Rename the draft and try archiving the stale version. | 201, 200, 409 |
| 25–27 | Save `id` from 25 as `taskId`, complete the task, record a planned 10% offer. | 201, 200, 201 |
| 28–31 | Record a ₹125 fee twice. Compare response IDs. Change the amount using the old key, then record a ₹50 expense with a new key. | 201, 201 with the same ID, 409, 201 |
| 32–34 | Read the host-filtered platform report, try the membership-only route, then inspect the audit log. | 200 with `totals.profit` equal to `"7500"`, 404, 200 |
| 35–37 | Refresh the session, replace `csrfToken` from 35, observe lost verification and sign out. | 200, 403, 204 |

If the verification window ends during testing, repeat 11–12. If the login expires, run 03, 08, 11 and 12, replacing both CSRF values, then resume. A wrong CSRF value produces `INVALID_CSRF`. A buyer without a staff role receives `FORBIDDEN`. If midnight UTC splits the entries, extend the report dates to include both days.

For a fresh run, use new `email`, `buyerEmail`, `offerCode`, `feeKey` and `costKey` values. Generate each new key with `[guid]::NewGuid().ToString()`. Grant the new staff email after 06. Reuse the same key when retrying the same entry.

## 4. Verify PostgreSQL

Open [inspect-admin.sql](../db/postgres/inspect-admin.sql) in a SQL editor connected to the local `ticketing_dev` database as `ticketing_owner`. Alternatively, run the whole file from PowerShell.

```powershell
Get-Content -Raw db/postgres/inspect-admin.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

Match `hostId` and `eventId` to the second result. The ledger has exactly two entries for the new host. The duplicate fee created no extra row. Audit includes an actor, target, reason and outcome for each committed change. After sign-out the Thunder user has no verified session unless signed in elsewhere.

## 5. What the API permits

All paths below are relative to `/api/v1`. These routes use the existing HTTP-only session cookies, origin and CSRF checks, input validation and rate limits. A host membership and a platform staff role are independent.

| Role | Access |
|---|---|
| Guest or ordinary buyer | No staff data. Public event browsing and existing buyer flows still work. |
| Support | Read users, hosts and events. Create and close operational tasks. |
| Finance | Read platform financial reports only. |
| Admin | Staff directories, lifecycle actions, offers, tasks, financial reports, manual fee and expense entries, audit history. |
| Host owner or host finance member | `GET /hosts/:hostId/sales` for their own organization. No platform expenses, profit or staff access from membership alone. |

- `POST /admin/challenge` sends an eight-digit code. `POST /admin/challenge/verify` accepts `{"code":"01234567"}`. The database binds the digest to the current access key, caps guesses and clears approval on refresh or revocation. The older `GET /admin/access` checks the role only. All sensitive endpoints, including independent host verification, enforce the additional verification.
- `GET /admin/{users,hosts,events,tasks,offers,audit}` supports `q`, `limit` from 1 to 50, and `cursor` set to the preceding `nextCursor`. Search names by substring and user emails by exact address. Audit results are newest first. Directory results use stable UUID order.
- All changes require a reason of 5–500 characters. A successful change and its audit record commit together. The API has no generic role editor. Admin-created buyers obtain credentials through the existing one-time password reset flow. Staff cannot moderate their own accounts, other privileged accounts or organizations they belong to.
- Use `PATCH` for explicit lifecycle changes. Closing a buyer preserves financial history and blocks sign-in. Host suspension is reversible and only applies to verified hosts. Archive a draft to retire it. Pause or resume future sales of a published event using its current `expectedVersion`. New events remain drafts until the host schedules and publishes them. Active reservations block disruptive changes. No action here cancels sold tickets or initiates refunds.
- `POST /admin/offers` saves a campaign window and basis points. From [Phase 9.5](coupons.md), active codes are redeemable before order creation. The order amount stays fixed afterward.
- `GET /admin/reports?from=YYYY-MM-DD&to=YYYY-MM-DD&currency=INR` accepts an optional `hostId`. Both UTC dates are inclusive, up to 366 days. The host sales endpoint takes the same dates and currency. Both return signed integer strings in minor units. Only active ledger days are returned. Empty periods yield zero totals.
- Net ticket sales equal sales plus signed refunds and chargebacks. Recorded platform profit equals commission plus additional fees, less platform coupons, plus signed costs and adjustments. Use the same filters on `GET /admin/transactions` to see individual entries. Payouts and taxes are reported separately. This is an operational summary of recorded entries. It does not estimate missing operating costs or constitute audited accounts.
- `POST /admin/entries` accepts a positive integer amount in minor units, host ID, currency, reason and kind `fee` or `cost`. PostgreSQL applies the sign. Keep the same UUID `Idempotency-Key` for a retry. Changing the payload under an existing key returns 409. These entries affect reporting only and never contact a payment provider.

## 6. Design and checks

The [Express router](../apps/api/src/routes/administration.js) validates bounded, strict payloads before calling the [admin module](../modules/admin/index.js). The [migration](../db/postgres/migrations/014_administration.sql) keeps raw ledger and audit access out of the web role. Its entry point verifies the actor, current session and scope. Session row locks serialize code verification. Event versions reject stale edits. Changes use the same user, host and event locks as reservations to prevent a new hold from appearing between validation and commit.

The financial query uses a currency and time index for platform periods and the existing host index for scoped periods. PostgreSQL groups entries by UTC day before returning data. Node adds at most 366 daily rows with `BigInt`. Sensitive data stays out of shared caches. Benchmark this primary-database implementation against representative traffic before deciding on daily rollups or a reporting replica.

The local provisioning script only accepts an existing, active, password-bearing `@example.test` user on the loopback Compose database outside production. It invalidates outstanding sessions and reset links when granting access. Production provisioning must use a separate, controlled operator process. Use a strong independent factor such as WebAuthn before production rollout. Mailbox codes share a recovery channel with password resets. For a multi-instance deployment, move per-process rate limits to a shared store.

The [integration suite](../tests/integration/admin.js) checks database grants, scoped reads, code replay, session rotation, live reservations, precise totals beyond JavaScript's safe integer range, retry safety and the exported Thunder requests. The [Chrome test](../tests/e2e/admin.cjs) uses a disposable GitHub Actions database, exercises registration through sign-out, and saves browser screenshots under the workflow artifact `phase-8-screens`. The screenshots below use synthetic ledger data from that test.

![Financial overview on desktop](admin-desktop.png)

[View the phone layout with an expanded ledger day](admin-mobile.png)
