# Phase 12 · Buyer accounts

[Profile](account-profile.png) · [Preferences](account-preferences.png) · [Mobile](account-mobile.png) · [Saved and recent](account-library.png)

## Run locally

Start Docker Desktop. Stop the previous development API with Ctrl+C. Run these commands separately from your VS Code PowerShell terminal at the repository root.

```powershell
git fetch origin
git switch phase-12/account
npm ci
npm run setup:account
npm run test:account
npm start
```

Setup applies migration 018 and grants on your existing local PostgreSQL volume, seeds the booking demo and builds the React app. It uses your existing server .env. No Cloudinary credentials are needed. The automated suite creates a separate temporary database using TEST_DATABASE_URL. Only point that setting at the disposable local cluster.

Open [My account](http://127.0.0.1:8001/local/discover/?account=1) using the port configured by PORT and APP_ORIGIN. If you use the isolated staging stack, run `npm run stage:up` to rebuild it and use port 8010 in a separate browser profile. Do not reuse a browser login across ports on the same hostname.

## Visual checks

1. Browse as a guest, then select **My account** and register a disposable buyer. Use a different email from the Thunder Client fixture. The login email is read-only.
2. Fill in preferred city, display name, international phone, birthday or bio. Save and reload. Upload a still JPEG, PNG or WebP under 2 MiB and 16 megapixels. Photo changes save immediately. The server verifies the decoded format, strips metadata and retains only a private 160 × 160 WebP thumbnail. Remove it to restore the initial.
3. In **Preferences**, select interests, genres and languages. Enable personalized recommendations and recently viewed events. Save. Both are off by default. Show reminder and offer preferences persist, but this phase does not send those emails.
4. Open **Discover** with the search filters cleared. Look for **For you** above the normal results. Try the Surat concert Echo Harbor. Choose **Save event** on its show page, then open **Saved & recent**. Repeat visits should leave one entry. Clear history and check that the saved event remains.
5. Open **My bookings** to see order history, payment status and ticket links. Use **Security** to revoke a second login created in a private browser window. The revoked window should lose access on its next authenticated request.
6. Disable recent history and save. Existing history is erased. Disable personalized recommendations and save to remove **For you**. Two tabs editing the same revision should produce a stale edit warning on the second save.
7. Optional destructive check on a disposable account only. Deletion requires the current password and typing DELETE. It anonymizes the user row, removes credentials, reset tokens, profile, history, favorites and reviews, and revokes sessions. Linked financial, audit and booking records remain. Team members, staff, buyers with active holds, upcoming confirmed shows and certain unresolved payments cannot self-delete.

## Thunder Client and PostgreSQL

Import [the collection](../tests/thunder/phase12-collection.json) and [the local environment](../tests/thunder/phase12-local.json). Select that environment, enable the cookie jar, set a fresh test email and a local test password of 12–128 characters. Keep credentials out of Git. Run 01–15 in order. Copy the returned csrfToken into the environment after **01** and replace it after **03**. Request 06 deliberately expects 409 for an outdated revision. Request 15 expects 401 after logout. The collection never deletes an account. Use a new disposable email on each repeat.

After 11, open [inspect-account.sql](../db/postgres/inspect-account.sql) in the VS Code PostgreSQL extension connected to the local ticketing_dev database as the development owner. Match the test email and execute the file. Expect one saved event, one recent event and an active session. After 15, history and active sessions should both be zero. The query omits passwords, token digests and image bytes.

## Recommendation rules and limits

The feed ranks the next 250 public on-sale performances with sales still open. It keeps the highest scoring performance per event, returns up to six and shows the first three on Discover. The standard guest catalog stays available. Interests add 30 points, city 20, genre 15, language 10, category from recent confirmed orders for publicly listed shows 10, viewed category 5 and recent favorite count up to 10. The tie-breakers are time and event ID. Hosts can supply a language and a genre on drafts. Missing metadata earns no points. No buyer data goes into Elasticsearch or shared Redis entries. Recently viewed history holds at most 12 distinct event IDs.

This first ranking model is bounded by the candidate window. It can miss shows further in the future. Evaluate ranking quality and query plans with realistic catalog sizes before scaling it up.
