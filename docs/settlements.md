# Phase 14 · Host earnings and platform profit

[Desktop finance report](finance-desktop.webp) · [Mobile report](finance-mobile.webp) · [Host sales](host-earnings.webp)

## Run locally

Stop the old API and worker with Ctrl+C. Keep Docker Desktop running, the existing database volume and the ignored root `.env`. From the project folder in PowerShell run the following commands.

```powershell
git fetch origin
git switch phase-14/settlements
git pull --ff-only origin phase-14/settlements
npm ci
npm run setup:settlements
npm run test:settlements
npm run start:local
```

Setup applies migration 020, refreshes database permissions and builds the web app. The tests use a disposable database. Keep the last terminal running and check for `listening` and `payments_ready`. The links below assume `PORT=8001`, `APP_ORIGIN=http://127.0.0.1:8001` and local simulated payments. See [staff login and host approval](payment-recovery.md) if needed.

## Compare two bookings

Use a verified host with no other sales today, an independent admin and a buyer in separate browser profiles. Use the same currency and UTC day for all three views.

1. In [Host studio](http://127.0.0.1:8001/local/discover/?host=1), publish a show with at least four available ₹650 seats. Copy the host UUID from the `org` URL parameter.
2. In [Admin](http://127.0.0.1:8001/local/discover/?admin=1), verify the staff code. Under **Offers → Add offer**, enter a fresh code such as `SURAT20`, a discount of `2000` basis points (20%), a start yesterday, an end tomorrow and a reason. Set Event ID to the test event UUID or leave it blank for all events. Confirm.
3. In [Discover](http://127.0.0.1:8001/local/discover/), book three ₹650 seats together without a code. Approve the test payment once. Wait for the tickets. In Host studio, open **Sales** and check the first row of the example below.
4. Hold one more ₹650 seat. Apply the code under **Reservation**, check ₹520 due, create the order and complete the test payment. Refresh **Sales**. Check **Events → View bookings** for the order amounts.
5. In **Admin → Finances**, set INR, today's UTC date in both fields and the host UUID. Click **Apply**. Expand the ₹520 transaction to see the coupon, rate and IDs. Check both rows, then clear Host ID and apply again for all hosts. Expand the daily ledger for totals.

| Order | Ticket value | Buyer paid | Coupon cost | Commission | Host earns | Platform profit |
|---|---:|---:|---:|---:|---:|---:|
| Three seats | ₹1,950 | ₹1,950 | ₹0 | ₹97.50 | ₹1,852.50 | ₹97.50 |
| One seat with 20% off | ₹650 | ₹520 | ₹130 | ₹32.50 | ₹617.50 | −₹97.50 |
| **Both orders** | **₹2,600** | **₹2,470** | **₹130** | **₹130** | **₹2,470** | **₹0** |

The host earns ₹617.50 per seat in both bookings. The platform earns ₹130 in commission and spends ₹130 on the coupon. If you record an additional ₹20 expense for that host on the same day, profit becomes −₹20. Manual entries are permanent. Never re-enter automatic commissions or coupons.

![Admin report with a discounted transaction expanded](finance-desktop.webp)

## Verify in Thunder Client

Import the [collection](../tests/thunder/phase14-collection.json) and [environment](../tests/thunder/phase14-local.json). Select **TicketMaster Phase 14 local**, enable cookies, clear stale local cookies and fill in your existing staff email and password locally. Set `hostId` to the host UUID and `day` to the payment date in UTC, e.g. use `[DateTime]::UtcNow.ToString('yyyy-MM-dd')` for today. Keep credentials and codes out of Git.

| Requests | Check |
|---|---|
| 01–02 | Save `csrfToken` from 01, then replace it with the value from 02 after sign-in. |
| 03–04 | Send a code, copy the newest eight-digit token for this email from `.local-mail/admin-*.json` into `code` and verify. Thunder has a separate session from the browser. |
| 05 | For the two bookings above, expect totals in paise. `commission` and `coupons` each equal `"13000"`, `hostNet` equals `"247000"` and `profit` equals `"0"`. |
| 06–07 | Compare host transactions and all hosts. Find the discounted order with `amount="52000"`, `hostNet="61750"` and `profit="-9750"`. |

Admin and finance staff with verified sessions can read `GET /api/v1/admin/reports` and `GET /api/v1/admin/transactions`. Both require `from`, `to` (inclusive UTC dates, up to 366 days) and `currency`. Optionally add `hostId`. Transactions accept `limit` from 1 to 50. For another page, pass `nextCursor` as `cursor` with the same filters. Host owners and finance members use their own session and `GET /api/v1/hosts/{hostId}/sales` with the date and currency filters. Host reports omit platform profit and expenses.

## Verify in PostgreSQL

In pgAdmin, select the local `ticketing_dev` database as the database owner. Open **Query Tool**, load [inspect-settlements.sql](../db/postgres/inspect-settlements.sql) and run it. The first two queries show individual postings and 30-day totals by currency. The last two should return zero rows. With a client that shows only the last result, run each SELECT separately with the script's search path and UTC settings.

From the repository root, PowerShell can also show all four results.

```powershell
Get-Content -Raw db/postgres/inspect-settlements.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

## Accounting rules

- PostgreSQL fixes the commission rate at order creation. The default is 500 basis points (5%). Each seat uses its price after any seat-level discount, before platform coupons, excluding taxes and service fees. Round each commission to the nearest minor unit, halves up, then sum. Host earnings equal ticket value less commission.
- The platform funds the full coupon, including a 100% discount. Gross platform earnings equal commission plus additional fees. Profit equals earnings less coupons and recorded costs, plus signed adjustments. Missing expenses such as payment processing fees must be recorded before profit reflects them. Net collections track payments, signed refunds and chargebacks separately. Payouts and taxes are separate from operating profit.
- Confirmation, ticket issuance and allocation commit together. Repeated payment notifications cannot create another allocation. A confirmed order marked refunded reverses the original allocation. Cash refunds post separately. A late capture on an expired hold creates no host earnings or commission. A cash entry alone does not change an order's status.
- Existing confirmed orders get credit for historical coupons. All orders created before migration 020 retain a zero commission rate, including pending orders. Buyer receipts are unchanged. For a new default, use a new owner migration such as `ALTER TABLE ticketing.orders ALTER COLUMN commission_bps SET DEFAULT 400;` for 4%. Never edit an applied migration.
- These entries record what the platform owes hosts and spends on promotions. They do not transfer money, check a funding balance or initiate bank payouts. Local checkout uses simulated money.
