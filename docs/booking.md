# One seat, one owner

[Folder guide](../README.md) · [Architecture](architecture.md) · [Feature index](features.md)

[Try the Phase 6 implementation](reservations.md) · [PostgreSQL functions](../db/postgres/migrations/012_booking.sql) · [HTTP tests](../tests/integration/booking.js)

Phase 6 implements seat selection, quotes, holds, release, expiry, pending orders and private history. [Phase 7](payments.md) adds payment verification, reconciliation and QR tickets in test mode. See the [settlement transaction](../db/postgres/migrations/013_payments.sql) and [payment tests](../tests/integration/payments.js).

**Invariant.** For a given performance and seat, at most one buyer may hold the seat at a time, and at most one valid ticket may exist. PostgreSQL enforces ownership on the primary. Every API instance and worker must follow the same rules, including scheduled cleanup, cancellations and administrative changes.

## What the browser sends

```http
POST /api/v1/holds
Content-Type: application/json
Idempotency-Key: 19afd256-6cec-4738-83d4-0ea836abea21
X-CSRF-Token: <session-bound-token>

{"performanceId":"P1","seatIds":["A12","A13"],"expectedPriceVersion":7}
```

These are illustrative IDs. Use the UUIDs from the public showtime and seat APIs. The server obtains the buyer from the session, checks purchase limits and derives venue, host, currency, fees and taxes from the performance. On a stale price, return `409 PRICE_CHANGED`. The buyer reviews updated prices before retrying. A successful response contains the hold ID, server time, expiration, itemized price, currency and total. The browser never sets the payment amount.

## Persistent safeguards

The [implemented schema](schema.md) has one inventory row per performance and seat. Its generated state comes from the nullable hold and order references. The deadline lives on the hold, so all seats in a group expire together. The [database guide](database.md) describes the trigger order and which checks remain in the application.

- The inventory primary key provides one row to lock. Check ownership and eligibility after the lock is acquired. Verify the affected count on every update.
- The database cross-checks performance, seat map, tier, quoted seats, buyer, currency and order with composite foreign keys.
- A unique partial index allows at most one valid or scanned ticket for a performance seat. In the first version, sold inventory is terminal. Refunds do not automatically reopen the seat.
- General admission without assigned seats is a future extension. It would need a separate section capacity model or one anonymous inventory slot per admission.

## Hold transaction

1. Authenticate the buyer, validate a bounded list of distinct seats for one performance and sort IDs. Require a fresh idempotency key per intended operation. Store a canonical request fingerprint so the key cannot be reused for a different selection.
2. Begin a short transaction. Lock the buyer row and verify the active buyer role. Claim the unique request key. For an identical retry return the recorded outcome or signal that work is in progress. Reject a mismatched replay. Replaying a successful hold must never extend its lifetime.
3. Check publication, sales window, price version and account limits under appropriate locks. A shared lock on the performance can allow independent buyers while excluding cancellation. Count active, unexpired holds and converted seats for the buyer against the eight-seat cap for that performance. Use a consistent lock order across all write paths.
4. Fetch the requested inventory rows on the primary in deterministic order. Bind typed parameters. Missing rows, duplicate IDs or seats outside the plan invalidate the request.

```sql
SELECT s.seat_id, s.state, s.hold_id
FROM ticketing.performance_seats s
WHERE s.performance_id = $1 AND s.seat_id = ANY($2::uuid[])
ORDER BY s.seat_id
FOR UPDATE OF s;
```

5. After locking inventory, reload any referenced holds and their deadlines. Then read the database wall clock using `clock_timestamp()`. Compare against one captured value. PostgreSQL `now()` is fixed at transaction start and can be stale after waiting. Accept only `available` or `held` rows whose deadline has passed. If any seat is unavailable, leave all inventory unchanged and return `409 SEAT_UNAVAILABLE`. Failures roll back the request key. Successful receipts are retained for at least 24 hours.
6. Create one hold and immutable item quotes. The initial five-minute limit is shortened if sales close or the show starts sooner. Link every seat to the same hold and its deadline. Keep the inventory locked, exclude sold seats and require the affected count to equal the distinct requested count. Roll back the entire transaction on a mismatch.
7. Save the replay result and an availability outbox event together with the hold. Commit before responding. Set short lock and statement timeouts. Distinguish a busy database from a confirmed seat conflict. A caller uncertain of the outcome retries with the same key.

The expiry worker releases expired holds in batches of 100. It may modify only rows still owned by the expired hold and still past their deadline. A new buyer can reclaim an expired seat under lock even if a worker is down. An old timer or message cannot release a replacement hold. Expired holds are ineligible for confirmation even if no sweep has run.

### Why the second buyer loses

| Time | Buyer 1 | Buyer 2 |
| --- | --- | --- |
| 0 ms | Sees P1 / A12 available | Sees the same availability |
| 2 ms | Locks P1 / A12 | Requests the same row and waits |
| 8 ms | Writes hold H1 and commits | Acquires the lock and sees H1 |
| 9 ms | Receives a hold and deadline | Receives 409 if H1 is still live |

Times are illustrative. If buyer 1 rolls back, buyer 2 can proceed. If buyer 2 requests A12 and A13 together, the conflict leaves A13 untouched. A request for P2 / A12 locks a different row.

## Checkout and payment

```text
Inventory    available ── hold ──► held ── verified payment + live owner ──► sold
                 ▲                  │
                 └── expiry/release ┘

Order        pending_payment ──► confirmed
                    └──────────► expired or cancelled

Late charge  payment received after loss of ownership ──► refund pending ──► refunded
```

1. **Create the order.** Check the signed-in buyer and live hold under lock. Insert one pending order per hold, preserving the quote and deadline. Return the existing order on a retry. Starting payment does not automatically extend the deadline.
2. **Start payment.** Persist a single active attempt for the order with a stable provider idempotency key. Enforce uniqueness for active attempts. Commit, then contact the provider using hosted checkout or tokenized payment. Never hold database locks while a user enters card details. If the call times out, recover that same attempt by key or provider reference. Resolve an unknown result before allowing a new attempt.
3. **Receive proof.** Mount the provider's raw-body Express route before general JSON parsing. Verify the signature and timestamp using the provider SDK and correct environment secret. Check merchant, environment, provider reference, amount, currency and successful payment state against the attempt. Reject forged requests. Durably record verified events with a unique provider event ID before returning success. Quarantine unmatched events for reconciliation. A browser redirect cannot issue a ticket.
4. **Finalize once.** A worker invokes the booking use case. Lock the affected records in a consistent order, recheck the order, attempt, performance, deadline and every seat's hold ID. For a valid captured payment, mark all seats sold, record the payment, confirm the order, issue one ticket per seat and enqueue the receipt in one transaction. Consume the inbox event atomically. A repeated event or a different event for the same successful charge returns the existing result. Never regress a confirmed order on an older failure event.
5. **Resolve late success.** If ownership has expired or changed, leave the new owner's allocation untouched. Record the funds and enqueue an idempotent refund for a captured charge, or void an authorization. Alert on unresolved refunds. An extra distinct charge for a confirmed order also needs reconciliation. Avoid falsely displaying a completed refund until the provider confirms it.
6. **Recover missed events.** A scheduled job compares unresolved attempts with the provider and feeds verified results through the same transition rules. Display a pending state with an order lookup while the outcome is unknown. Use a bounded retry policy and review dead letters.

This flow assumes a provider that supports idempotency and status lookup. For providers with separate authorization and capture, introduce an explicit capture-pending allocation and recovery policy before enabling them. Keep the payment adapter behind the payments module. Never store raw card numbers or security codes.

## End-to-end targets before live sales

The [database tests](../tests/integration/database.test.js) cover the storage layer. The [Phase 6 tests](../tests/integration/booking.js) add API races, account boundaries, idempotency, pending orders and cleanup. Stripe calls are simulated in the tests. Real provider and production load testing remain separate.

| Suite | Scenario | Required result |
| --- | --- | --- |
| Integration, real PostgreSQL | Release 100 distinct buyers simultaneously against one seat from multiple API instances | One live hold, no duplicate allocation. Resolve any transient busy responses by retrying the same keys. |
| Integration | Compete for [A12, A13] and [A13, A14] in opposite input orders | At most one complete group succeeds. No partial group or leaked locks. |
| Integration | Reserve A12 for two different performances | Both succeed independently. |
| Integration | Run cleanup and a delayed payment after another buyer reclaims the seat | New hold survives, old order gets no ticket, one compensation action exists. |
| Contracts | Replay the same request and then change the seat IDs under the same key | Identical response on replay, conflict on changed payload. |
| Integration | Duplicate and reorder provider events, stop the worker after commit and deliver again | One settled order, one valid ticket per seat and one recorded effect per provider operation. |
| End to end | Browse logged out, sign in, return to changed availability, retry checkout | Selection survives sign-in, conflict is visible and the displayed quote matches checkout. |
| Authorization | Try guest purchase, cross-account order read, foreign host edit and a public admin role assignment | Every unauthorized operation fails without exposing private data. |
| Load and recovery | Hot sale, stale caches, database failover, slow provider and job backlog | Preserve ownership, bound queues, recover pending payments and record latency and rejection rates separately. |
