import { child } from '../telemetry/tracing.js';

// The actor must come from a validated session. Clear it explicitly for guests.
// SET LOCAL ends at COMMIT or ROLLBACK, including on reused pooled connections.
export function withActor(pool, actorId, work) {
  return child('postgres.transaction',()=>transaction(pool,actorId,work));
}

async function transaction(pool,actorId,work) {
  const db = await child('postgres.acquire',()=>pool.connect());
  let discard = false;
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await db.query('SET LOCAL search_path = pg_catalog, ticketing, pg_temp');
    await db.query("SELECT set_config('ticketing.actor_id', $1, true)", [actorId ?? '']);
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    db.release(discard);
  }
}

export async function command(db, statement, values) {
  const { rows } = await db.query(statement, values);
  return rows[0].result;
}

// Each list query fetches one extra record to determine whether a next page exists.
export function page(rows, limit, key = 'id') {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)[key] : null };
}
