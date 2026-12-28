# Phase 9.5 · Coupons, showtimes and public events

[Coupon field](studio-coupon-entry.png) · [Mobile discount](studio-coupon-mobile.png) · [Payment total](studio-coupon-payment.png) · [Schedule errors](studio-schedule-errors.png) · [Public listing](studio-public.png)

## 1. Update your local project

Keep Docker Desktop, your PostgreSQL volume and your existing ignored `.env`. Stop the old API and workers with Ctrl+C, then run these commands in VS Code PowerShell from the folder containing `package.json`.

```powershell
git fetch origin
git switch phase-9.5/checkout-and-discovery
git pull --ff-only origin phase-9.5/checkout-and-discovery
npm ci
npm run setup:coupons
npm run test:coupons
npm start
```

Setup applies migration 017, updates the API's restricted grants and builds the UI. The tests use a disposable database. They leave no test accounts or codes in your development database. Keep `PORT=8001` paired with `APP_ORIGIN=http://127.0.0.1:8001`. If your API prints another port, use it in both browser and Thunder Client.

For local payment simulation use `PAYMENT_MODE=local` and run `npm run payment:worker` in a second terminal. PostgreSQL alone is enough for the catalog. If you use the optional Phase 5 stack, start Redis and Elasticsearch and run `npm run search:worker` in a third terminal. Use `npm run test:discovery` with those local services for the additional search integration suite.

## 2. Schedule and publish as a host

1. In [Host studio](http://127.0.0.1:8001/local/discover/?host=1), open your saved draft from **Events**. Use an available hall. Check the displayed time zone.
2. For a single show tomorrow, use 7:30 PM to 9:00 PM on the same date. Enter 7:31 PM as the sales opening time and 9:01 PM as the closing time. **Add showtime** should mark both sales fields and save nothing.
3. Click **Use default sales times**. Both optional fields clear, keeping your venue, performance times and prices. Sales open immediately and close at the start. Enter 650 as the INR price for one section and fill every remaining section. Choose **Add showtime**.
4. A venue is reserved for the entire start-to-end interval. For repeat screenings, add each performance separately before publishing. Each performance gets its own inventory. Set sales opening before closing and close no later than showtime. The closing time must still be in the future.
5. A verified host owner can publish. If the account is pending, follow [host verification](host-studio.md) first. After publishing, select **View host on Discover**. The **Open ticket page** link opens the event directly.

## 3. Verify the public page without signing in

Open [Discover](http://127.0.0.1:8001/local/discover/) in a private window. Clear filters and search by event title or host name. Try the correct city and date. **Surat** also matches **Surat (M Corp.) (Part)**. Open the card and confirm the venue, time, map and price. Guests can view listings and seats. Holding a seat requires a buyer account.

Discover shows published events from verified hosts with a future, priced, on-sale performance whose sales closing time has not passed. Advance listings can appear before sales open. Drafts, suspended hosts, paused events and ended shows stay off the public list. The initial page is ranked and paginated. Use search or **Load more events** for shows beyond the first six.

Fresh searches read PostgreSQL while any publication job remains unacknowledged. This avoids stale cached results during indexing, at the cost of extra database traffic. Existing search cursors retain their original source. Refresh an already-open list after publication. If the API keeps reporting PostgreSQL when you expect Elasticsearch, check the worker and dead letters in [Monitoring](monitoring.md).

## 4. Create and redeem a coupon

1. In [Admin → Offers](http://127.0.0.1:8001/local/discover/?admin=1), verify your staff session and choose **Offers → Add offer**. Use a new code such as `SURAT20`, enter `2000` basis points for 20%, start yesterday and end tomorrow in your browser's local time. Give a reason and confirm. For the walkthrough, leave Event ID blank to cover all shows. To limit the code to one show, enter the event UUID shown in Host studio.
2. In the buyer window, choose a seat and sign in. Click **Hold seats**. The **Coupon code** field is in **Reservation** above the total. The five-minute timer continues while you review discounts.
3. Try an invalid code. The original price stays unchanged. Clear it or try `surat20` and click **Apply**. For a ₹650 seat you should see ₹130 savings and ₹520 due. Remove the code to return to ₹650, then apply it again.
4. Choose **Create pending order → Continue to payment**. The checkout screen should show the same code, savings and amount. Use the local payment simulator if you want to confirm a sale. Verify the net amount in Host studio.

![Coupon entry after holding a seat](studio-coupon-entry.png)

One active code is allowed per order. Existing in-window admin offers are eligible. There is no per-buyer or campaign redemption cap. The server checks event scope and time again at order creation. It rounds the discount once on the ticket subtotal to the nearest minor unit, excluding fees and taxes. Previewing never changes inventory, extends a hold or reserves the discount. Refreshing before order creation requires reapplying the code. Once ordered, the amount is fixed, even if the code later expires. Fully discounted orders use the complimentary ticket path.

## 5. Thunder Client and SQL

Import the [15 requests](../tests/thunder/phase9.5-collection.json) and [environment](../tests/thunder/phase9.5-local.json). Select **TicketMaster Phase 9.5 local**, enable cookies and clear previous cookies for this local origin. Use an existing buyer's email and password in your local environment. Set `eventName` to the title of a show with open sales, and `couponCode` to an active code from step 4. The defaults use Echo Harbor and SURAT20. Run in order.

| Requests | What to check | HTTP |
|---|---|---|
| 01–02 | Copy the matching item's `performanceId` into the environment. From 02 save one available seat's `id` as `seatId` and the top-level `priceVersion`. | 200, 200 |
| 03–04 | Save the response `csrfToken` each time. | 200, 200 |
| 05 | Save the response `id` as `holdId`. Finish the remaining steps before the hold expires. | 201 |
| 06–08 | Reject an unknown code, preview valid savings, then confirm the held price is unchanged. | 409, 200, 200 |
| 09–12 | Reject a forged total. Save request 10's `id` as `orderId`. A retry returns that same ID. Changing the coupon with the same key fails. | 400, 201, 201, 409 |
| 13–15 | Read the discounted order, cancel it without charging, release the seat and sign out. | 200, 200, 204 |

Generate new `holdKey` and `orderKey` values with `[guid]::NewGuid().ToString()` for each new run. Keep the keys unchanged within a run. Never commit your credentials.

Run [inspect-coupons.sql](../db/postgres/inspect-coupons.sql) in a query editor connected to your local `ticketing_dev` database as owner, or use PowerShell.

```powershell
Get-Content db/postgres/inspect-coupons.sql | docker compose --env-file .env -f infra/local/postgres.compose.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U ticketing_owner -d ticketing_dev
```

Check the discount and total in minor units. A ₹650 ticket with 20% off shows 65000, 13000 and 52000. The Thunder order ends as cancelled. A separate paid order should be confirmed.
