# Phase 13 · Discover and refresh experience

[Desktop](design-discover.webp) · [Phone](design-mobile.webp) · [Booking](design-booking.webp) · [Host studio](design-host.webp) · [Staff sign-in](design-admin.webp)

## Run from VS Code

Stop the previous server with Ctrl+C, start Docker Desktop, and run these commands from the project root in PowerShell.

```powershell
git fetch origin
git switch phase-13/design
git pull --ff-only origin phase-13/design
npm ci
npm run setup:design
npm start
```

Open [Discover](http://127.0.0.1:8001/local/discover/) using your existing APP_ORIGIN. Adjust the port if yours differs. Keep the ignored server .env. Setup starts local PostgreSQL, applies existing migrations and grants, seeds booking and discovery fixtures and builds React. Existing sample showtimes are preserved, so dates, order and available listings may differ. If you use a running Elasticsearch stack, run `npm run search:reindex` to refresh its catalog after setup. PostgreSQL works on its own.

The [demo photos](photography.md) are served as local WebP files. Host events use category artwork. This phase adds no host poster upload, Cloudinary keys, schema changes or new API endpoints.

## Verify refresh

1. Switch to dark mode. Open Chrome DevTools, select **Network**, enable **Disable cache**, select **3G**, then press Ctrl+Shift+R.
2. Look for the [TicketMaster loading screen](design-refresh.webp). It uses the saved theme. The HTML contains the mark and progress line before React starts. The app offers a reload link if startup takes over 12 seconds.
3. The [catalog skeleton](design-skeleton.webp) appears while events load. It gives way to actual listings as soon as they arrive. Fast refreshes can skip visible intermediate frames. There is no artificial delay.
4. In DevTools under **Rendering**, emulate reduced motion and refresh. The line and placeholder blocks should stay still. Restore the Network and Rendering settings afterwards.

## Check real interactions

- Use the featured arrows and dots, then **Get tickets**. Confirm the title and showtime match. Refresh the deep link, select a seat and check the price. Sign in to hold seats. Coupon entry appears after a successful hold. For simulated purchases, run `npm run payment:worker` in a second terminal and use the [checkout walkthrough](payments.md).
- Try **Sports**, search by title or artist, enter a city, change sort and open **Filters** for local date and maximum price. Search for a nonsense title and use **Show all events**. An empty search and a failed request have separate recovery actions.
- Switch to a phone viewport. Swipe the category strip, test the account button, and confirm the page fits. Use Tab and Enter to navigate on desktop.
- Visit [My account](http://127.0.0.1:8001/local/discover/?account=1), [Host studio](http://127.0.0.1:8001/local/discover/?host=1) and [staff](http://127.0.0.1:8001/local/discover/?admin=1). Refresh each route in both themes. Existing [account](account.md), [host](host-studio.md) and [staff](admin.md) permissions and Thunder Client collections still apply.

## Automated checks

Run `npm test` against your disposable test cluster. The GitHub browser workflow also runs [design.cjs](../tests/e2e/design.cjs) with DESIGN_BROWSER=1 and Playwright Core on the isolated account fixture. It pauses JavaScript, CSS and API requests independently, checks theme persistence, reduced motion, responsive layouts, real navigation, seat selection and retry after a simulated 503. Review the design PNGs in the ticketing-screens artifact.
