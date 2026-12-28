import { createHash } from 'node:crypto';
import { command, page, withActor } from '@ticketing/platform/postgres/index.js';

// Construct a canonical payload explicitly. JSON field order and seat selection
// order must not create different requests for the same set of seats.
function fingerprint(values) {
  return createHash('sha256').update(JSON.stringify(values)).digest();
}

export function booking(pool, actor, work) {
  return withActor(pool,actor,async db=>{
    await db.query("SET LOCAL lock_timeout='750ms'");
    return work(db);
  });
}

export function reserve(db, {performanceId,seatIds,expectedPriceVersion}, key) {
  const seats = [...seatIds].sort();
  return command(db,'SELECT reserve_seats($1,$2,$3,$4,$5) AS result',
    [performanceId,seats,expectedPriceVersion,key,fingerprint([performanceId,seats,expectedPriceVersion])]);
}

export function previewCoupon(db,{holdId,couponCode}) {
  return command(db,'SELECT preview_coupon($1,$2) AS result',[holdId,couponCode]);
}

export function checkout(db,{holdId,couponCode},key) {
  const digest=fingerprint(couponCode?[holdId,couponCode]:[holdId]);
  return command(db,'SELECT start_checkout($1,$2,$3,$4) AS result',[holdId,key,digest,couponCode]);
}

export const release = (db,id) => command(db,'SELECT release_hold($1) AS result',[id]);
export const details = (db,id,isOrder) => command(db,'SELECT booking_details($1,$2) AS result',[id,isOrder]);

export async function activeHolds(db,{performanceId,cursor,limit}) {
  const {rows} = await db.query(`
    SELECT h.id,h.performance_id AS "performanceId", h.expires_at AS "expiresAt",
      o.id AS "orderId",h.currency,h.price_version AS "priceVersion"
    FROM holds h LEFT JOIN orders o ON o.hold_id=h.id
    WHERE h.buyer_id=actor_id() AND h.status='active' AND h.expires_at>statement_timestamp()
      AND ($1::uuid IS NULL OR h.performance_id=$1)
      AND ($2::uuid IS NULL OR (h.created_at,h.id)<(
        SELECT created_at,id FROM holds WHERE id=$2 AND buyer_id=actor_id()))
    ORDER BY h.created_at DESC,h.id DESC LIMIT $3`, [performanceId,cursor,limit+1]);
  return page(rows,limit);
}

export async function orders(db,{cursor,limit}) {
  const {rows} = await db.query(`
    SELECT o.id,o.hold_id AS "holdId",o.performance_id AS "performanceId",o.currency,
      o.created_at AS "createdAt",o.total_minor::float8 AS "totalMinor",h.expires_at AS "expiresAt",
      CASE WHEN o.status='pending_payment' AND h.expires_at<=statement_timestamp()
        THEN 'expired' ELSE o.status END AS status
    FROM orders o JOIN holds h ON h.id=o.hold_id
    WHERE o.buyer_id=actor_id() AND ($1::uuid IS NULL OR (o.created_at,o.id)<(
      SELECT created_at,id FROM orders WHERE id=$1 AND buyer_id=actor_id()))
    ORDER BY o.created_at DESC,o.id DESC LIMIT $2`,[cursor,limit+1]);
  return page(rows,limit);
}
