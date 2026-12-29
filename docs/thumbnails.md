# Phase 15 · Event thumbnails

[Create event](event-thumbnail.webp) · [Mobile upload](event-thumbnail-mobile.webp) · [Published search result](event-public.webp)

## Update the local project

Keep Docker Desktop running, the database volume and the ignored root .env. Stop the previous API and worker with Ctrl+C. Run these commands from the repository root in PowerShell.

```powershell
git fetch origin
git switch phase-15/event-thumbnails
git pull --ff-only origin phase-15/event-thumbnails
npm ci
npm run setup:thumbnails
npm run test:host
npm run start:local
```

Setup applies migration 021, updates the restricted role and builds the web app. The host tests run against a disposable database. The combined launcher runs the API and local payment simulator. Keep the terminal open.

## Verify the buyer experience

1. Open [Host studio](http://127.0.0.1:8001/local/discover/?host=1) as an owner or editor. Choose **Events → Create event**. Select a landscape JPEG, PNG or WebP under **Event thumbnail**. The limit is 2 MiB and 16 million pixels. Center the subject and aim for 1320 × 840. Try the sample in `apps/web/public/photos/guy.webp`.
2. Check the preview. Try removing it and selecting a different file. Fill in the details, save and refresh. The saved thumbnail should persist. Use **Edit draft** to replace it. Saving a text change alone keeps the existing image.
3. Add a future showtime, price the seats and leave both sales dates blank. A verified owner can publish. See [host approval](payment-recovery.md) if needed.
4. Visit [Discover](http://127.0.0.1:8001/local/discover/) in a private window. Search by title, open the card and compare the booking image. The same thumbnail appears when the event is ranked on the home page or featured in the carousel. Publishing does not guarantee a first-page position.
5. Create a second draft without a thumbnail. It should still save. Events without uploaded images retain the category or sample artwork.

![Host upload and preview](event-thumbnail.webp)

## Check storage and access

In pgAdmin, select the local ticketing_dev database as its owner and run this read-only query in Query Tool.

```sql
SELECT e.id, e.title, e.status, e.poster_asset_id, octet_length(t.image) AS webp_bytes
FROM ticketing.events e
LEFT JOIN ticketing.event_thumbnails t ON t.event_id = e.id
ORDER BY e.created_at DESC LIMIT 25;
```

In Thunder Client send a guest GET to `http://127.0.0.1:8001/api/v1/events/{id}/thumbnail/{poster_asset_id}` using both values from the query. Expect 404 for a draft and 200 with image/webp after verified publication. Each replacement changes the URL. Published images can be cached for 60 seconds. Draft previews require a host session and are never cached.

Draft creation and editing use the existing POST and PATCH routes. To include a file, send the image as a base64 data URL in `thumbnail` with Content-Type `application/vnd.ticketing.draft+json`. Omit it to keep the image or send null to remove it. Use the normal CSRF token and session. PATCH requires the current expectedVersion. Sharp validates the decoded image, applies orientation, discards metadata and converts it to WebP. PostgreSQL stores one optimized file per event in the same transaction as the draft. No original upload or image bytes go into the search index. Publication locks the draft.

## Remaining launch work

This is the local and staging implementation. The [feature index](features.md) is a design plan. The [staging guide](scaling.md) describes the limits of the current deployment.

- Payments support local simulation and Stripe test mode. Real charges, verified host payout accounts, transfers and reconciliation need a live provider setup. [Settlement reports](settlements.md) calculate earnings only.
- Admission scanning and delivery of ticket receipts are separate from issuing tickets in the app. See [payments](payments.md).
- Staging backs up PostgreSQL daily on the Docker host. Production still needs independent off-host backups, restore drills, failover, TLS, alert destinations and a measured capacity test. The local tests cannot establish 100 million daily visitors or 10 million bookings.
- PostgreSQL storage keeps the local flow independent of Cloudinary. For production traffic, move public media delivery to object storage and a CDN and measure cache hits and bandwidth.
