import { page } from '@ticketing/platform/postgres/index.js';

// Only actual changes fire the search outbox trigger. A retried PUT cannot
// inflate the score or reset a favorite's original timestamp.
export async function favorite(db, eventId, saved) {
  if (saved) {
    const visible = await db.query(`
      SELECT FROM events e JOIN hosts h ON h.id=e.host_id
      WHERE e.id=$1 AND e.status='published' AND h.status='verified'`,[eventId]);
    if (!visible.rowCount) return undefined;
    await db.query('INSERT INTO favorites(user_id,event_id) VALUES(actor_id(),$1) ON CONFLICT DO NOTHING',[eventId]);
  } else {
    await db.query('DELETE FROM favorites WHERE user_id=actor_id() AND event_id=$1',[eventId]);
  }
  return {eventId,saved};
}

export async function favorites(db, {cursor,limit}) {
  const {rows} = await db.query(`
    SELECT e.id,e.title,e.category,e.poster_asset_id AS "posterAssetId",f.created_at AS "savedAt" FROM favorites f
    JOIN events e ON e.id=f.event_id JOIN hosts h ON h.id=e.host_id
    WHERE f.user_id=actor_id() AND e.status='published' AND h.status='verified'
      AND ($1::uuid IS NULL OR f.event_id>$1)
    ORDER BY f.event_id LIMIT $2`,[cursor,limit+1]);
  return page(rows,limit);
}
