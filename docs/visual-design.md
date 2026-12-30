# Phase 16 · Visual design

[Discover](visual-design-discover.webp) · [Mobile](visual-design-mobile.webp) · [Dark mode](visual-design-dark.webp) · [Booking](visual-design-event.webp) · [Host studio](visual-studio-dashboard.webp) · [Finances](visual-finance-1280.webp)

![Discover with the featured event and ticket cards](visual-design-discover.webp)

## Local setup

Stop the previous API and worker. Keep Docker Desktop running and keep your existing database volume and root .env. Run these commands in VS Code PowerShell from the repository root.

```powershell
git fetch origin
git switch phase-16/visual-design
git pull --ff-only origin phase-16/visual-design
npm ci
npm run setup:visual
npm run start:local
```

Setup reuses the catalog, database migrations, grants and React build. This phase adds no database changes or secrets. Use the port from APP_ORIGIN if it differs from 8001.

## Design decisions

The [shared stylesheet](../apps/web/src/app/style.css) defines four text roles in rem. At the default browser font size these resolve to the following values.

| Role | Desktop | Up to 760 px | Examples |
|---|---:|---:|---|
| Display | 48 px | 32 px | Featured title and main page headings |
| Title | 22 px | 20 px | Section titles, dashboard totals |
| Body | 16 px | 16 px | Actions, form values, compact card headings |
| Metadata | 13 px | 13 px | Dates, venue, category, supporting text |

- Space sections on an 8 px grid. Use 4 px for close pairs such as an icon and its label. Seat geometry and responsive image sizes adjust to the viewport.
- Give the event title and ticket action priority. Keep date, time and venue together. The featured image sits alongside the details on desktop and above them on mobile.
- Use dark translucent layers behind light text on photography. If reduced transparency is requested or blur is unavailable, use opaque backgrounds. Keep finance tables, payment forms and the seating plan solid.
- Use ambient color on featured discovery and sign-in screens. Search and operational screens use neutral backgrounds.

## Visual checks

1. Open [Discover](http://127.0.0.1:8001/local/discover/). Switch themes, refresh, navigate the featured events with Tab and Enter, then search for an event. Clear filters to return to the featured view.
2. In browser device mode try 320, 390, 768 and 1440 px widths. Verify the page fits and the carousel controls stay clear of the details. The category strip scrolls separately.
3. Open an event and select seats. Check the summary and coupon entry in both themes. In [My account](http://127.0.0.1:8001/local/discover/?account=1), review profile settings.
4. Check [Host studio](http://127.0.0.1:8001/local/discover/?host=1) and [Admin finances](http://127.0.0.1:8001/local/discover/?admin=1). Compare earnings against the [Phase 14 example](settlements.md).
5. In Chrome DevTools, open Rendering and emulate reduced motion and reduced transparency. Confirm the skeleton stops animating and featured details remain readable.

The [browser suite](../tests/e2e/design.cjs) checks rendered text sizes, panel overlap, page overflow, theme persistence, loading states and navigation. GitHub Actions runs it with the [integration workflow](../.github/workflows/admin-review.yml).
