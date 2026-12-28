# Phase 11 · Find the slow part of a request

## Test in VS Code

Start Docker Desktop. From the repository root in PowerShell, run each step separately.

```powershell
git fetch origin
git switch phase-11/performance
npm ci
npm run stage:up
npm run stage:check
npm run stage:scale -- browse=3 booking=2 payment=2 indexer=1
npm run stage:load
Start-Process .\test-results\scaling.html
```

Rebuild staging even if Phase 10 is still running. This reuses the isolated staging volumes. The developer API on port 8001 can stay up. No live payment is sent. The load script creates disposable accounts in staging. Each run replaces the previous HTML and JSON files, so save copies to compare runs. Keep the same machine, replica counts and background workload. Allow rate limits to reset between runs.

## Read the report

1. Check for 322 timed calls, 25 expected conflicts, one winner in all five races and 18 identical order replays. Look for traffic at each instance and cached search responses.
2. Compare the original and proposed p95 limits side by side. The original goals still drive the summary and filter. A single winner per race cannot establish a reliable percentile.
3. Expand a row under **Inside the p95 request**. It shows the actual successful request at the client p95 rank. The fraction is Express time divided by total client time. The request ID links it to an API log. Nested measurements overlap.
4. If the fraction is small, check Docker CPU and memory, client scheduling and gateway queues before changing SQL. The remainder includes network transfer and JSON parsing. If the fraction is large, inspect the named operations.

| Measurement | What it covers |
|---|---|
| redis.read | Cache generation and result lookup |
| postgres.visibility | Publication backlog and cached card visibility, including pool wait |
| elastic.search | Index lookup on a miss or paginated search |
| postgres.listings | Public listing query, including pool wait. A request sharing another lookup may show only discovery.search |
| postgres.seats | One fresh public inventory query including pool wait |
| auth.session | Buyer session verification |
| postgres.transaction | Pool acquisition through commit or rollback |
| postgres.acquire | Waiting for a transaction connection, including connection setup |
| postgres.work | Business operation inside the transaction, including any lock waits |

**Thunder Client** — Send GET to `http://127.0.0.1:8010/api/v1/events?q=echo%20harbor` twice. Inspect the response headers `Server-Timing`, `X-Request-Id` and `X-Search-Cache`. A warm hit should show the Redis read and SQL visibility check. The staging gateway uses port 8010 by default. Timing headers are disabled in production and in the normal development app.

## Inspect PostgreSQL in VS Code

With the local PostgreSQL container running and your existing disposable TEST_DATABASE_URL in .env, run the following separately from staging measurements. Use `npm run setup:local` if the local database needs starting.

```powershell
npm run test:performance
code .\test-results\read-plans.json
```

The suite creates a temporary database and role, runs the two-listener PostgreSQL benchmark, writes a fresh scaling report, and profiles three reads using EXPLAIN (ANALYZE, BUFFERS) in a read-only transaction. Look for planning time, execution time, actual row counts and buffer reads. This fixture has 60 seats per Echo Harbor show. A sequential scan on a tiny table can be appropriate. These plans use fresh statements and do not estimate production performance or include time waiting for a connection.

## Changes and safeguards

* A nonempty cached search uses one database round trip for both publication lag and all event/show pairs. Empty hits still check lag. Pending publications use PostgreSQL and an existing pagination cursor retains its snapshot.
* Public seat maps use one parameterized statement against two schema-qualified public views. Identical seat pages already waiting on one API instance share the next read. The group is removed before SQL dispatch, so a subsequent request gets a new snapshot. Each response reads availability and price version in one snapshot. The old route used five database calls. The reservation still locks and revalidates the seat.
* Holds and checkout use four transaction calls instead of six for a single business statement, excluding authentication. Only fixed setup SQL is batched. The actor stays bound as a parameter and the 750 ms lock timeout stays transaction-local. Tests verify cleanup after both commit and rollback.

## Local comparison

PostgreSQL 17.12 over a Unix socket, Node 24.22.3, two Express listeners in one process. Five runs of main at 6355c8b and five runs of the final implementation on the same machine. Baselines were interleaved with an intermediate version, then the final five runs followed. These are the medians of each run's batch p95 in ms. For holds and checkout, each run first takes the median across its three six-success batches.

| Scenario | Main | Phase 11 |
|---|---:|---:|
| Search × 1 | 12.51 | 10.51 |
| Search × 4 | 13.73 | 13.23 |
| Search × 8 | 18.69 | 18.27 |
| Seat map × 6 | 35.09 | 29.49 |
| Independent holds × 6 | 21.17 | 21.17 |
| Checkout × 6 | 22.87 | 21.22 |

The intermediate seat query alone measured 39.49 ms. Grouping requests before dispatch brought the median to 29.49 ms. Individual runs varied. The local search path bypasses Redis and Elasticsearch, so only staging can exercise the cached path through the gateway. This small comparison cannot establish production capacity. Keep separate results from each environment.
