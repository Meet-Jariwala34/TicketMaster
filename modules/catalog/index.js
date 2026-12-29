import { command, page } from '@ticketing/platform/postgres/index.js';

export const createVenue = (db, hostId, data) =>
  command(db, 'SELECT create_venue($1,$2) AS result', [hostId, data]);
export const addHall = (db, venueId, data) =>
  command(db, 'SELECT add_hall($1,$2) AS result', [venueId, data]);
export const editVenue = (db, venueId, data) =>
  command(db, 'SELECT edit_venue($1,$2) AS result', [venueId, data]);
export const createEvent = (db, hostId, data) =>
  command(db, 'SELECT new_event($1,$2) AS result', [hostId, data]);
export const editEvent = (db, eventId, { expectedVersion, ...data }) =>
  command(db, 'SELECT edit_event($1,$2,$3) AS result', [eventId, expectedVersion, data]);
export const schedule = (db, eventId, { expectedVersion, ...data }) =>
  command(db, 'SELECT schedule_performance($1,$2,$3) AS result', [eventId, expectedVersion, data]);
export const removePerformance = (db, eventId, version, performanceId) =>
  command(db, 'SELECT remove_performance($1,$2,$3) AS result', [eventId, version, performanceId]);
export const archive = (db, eventId, version) =>
  command(db, 'SELECT archive_draft($1,$2) AS result', [eventId, version]);
export const publish = (db, eventId, version) =>
  command(db, 'SELECT publish_event($1,$2) AS result', [eventId, version]);

export async function venues(db, hostId, { cursor, limit }) {
  const { rows } = await db.query(`
    SELECT v.id, v.name, v.city, v.street_address AS address, v.country_code AS "countryCode",
      v.time_zone AS "timeZone", (
        SELECT jsonb_agg(jsonb_build_object('hallId', h.id, 'name', h.name, 'mapId', m.id,
          'version', m.version, 'sections', (
            SELECT jsonb_object_agg(section, total) FROM (
              SELECT section, count(*) total FROM seats WHERE map_id=m.id GROUP BY section
            ) counts
          )) ORDER BY h.name, m.version)
        FROM halls h JOIN seat_maps m ON m.hall_id=h.id WHERE h.venue_id=v.id
      ) AS plans
    FROM venues v WHERE v.host_id=$1 AND ($2::uuid IS NULL OR v.id>$2)
    ORDER BY v.id LIMIT $3`, [hostId, cursor, limit+1]);
  return page(rows, limit);
}

export async function events(db, hostId, { cursor, limit }) {
  const { rows } = await db.query(`
    SELECT id,host_id AS "hostId",title,category,poster_asset_id AS "posterAssetId",status,version::int FROM events
    WHERE host_id=$1 AND ($2::uuid IS NULL OR id>$2)
      AND EXISTS (SELECT FROM host_members WHERE host_id=$1 AND user_id=actor_id())
    ORDER BY id LIMIT $3`, [hostId, cursor, limit+1]);
  return page(rows, limit);
}

const eventFields = `e.id, e.title, e.category, e.description, e.metadata, e.status,
  e.poster_asset_id AS "posterAssetId", e.host_id AS "hostId", h.name AS "hostName"`;
const showFields = `p.id, p.map_id AS "mapId", p.starts_at AS "startsAt", p.ends_at AS "endsAt",
  p.sales_open_at AS "salesOpenAt", p.sales_close_at AS "salesCloseAt", p.status, p.currency,
  (SELECT jsonb_agg(jsonb_build_object('section', t.name, 'priceMinor', t.price_minor) ORDER BY t.name)
   FROM price_tiers t WHERE t.performance_id=p.id) AS tiers`;

// A single snapshot keeps the version and its showtimes consistent during editing.
export async function managedEvent(db, hostId, eventId) {
  const { rows } = await db.query(`
    SELECT ${eventFields}, e.version::int, ARRAY(
      SELECT to_jsonb(show) FROM (
        SELECT ${showFields},v.name AS venue,room.name AS hall,v.time_zone AS "timeZone"
        FROM performances p JOIN seat_maps plan ON plan.id=p.map_id JOIN halls room ON room.id=plan.hall_id
        JOIN venues v ON v.id=room.venue_id WHERE p.event_id=e.id AND p.status<>'cancelled'
        ORDER BY p.starts_at,p.id LIMIT 50
      ) show
    ) AS performances
    FROM events e JOIN hosts h ON h.id=e.host_id
    JOIN host_members m ON m.host_id=e.host_id AND m.user_id=actor_id()
    WHERE e.id=$1 AND h.id=$2`, [eventId, hostId]);
  return rows[0];
}

export async function publicEvent(db, eventId) {
  const { rows } = await db.query(`
    SELECT ${eventFields} FROM events e JOIN hosts h ON h.id=e.host_id
    WHERE e.id=$1 AND e.status='published' AND h.status='verified'`, [eventId]);
  return rows[0];
}

export async function showtimes(db, eventId, { cursor, limit }) {
  if (!await publicEvent(db, eventId)) return undefined;
  const { rows } = await db.query(`
    SELECT ${showFields}, p.price_version AS "priceVersion", p.venue_id AS "venueId", p.venue, p.hall, p.city, p.street_address AS address,
      p.country_code AS "countryCode", p.time_zone AS "timeZone",
      (p.status='on_sale' AND statement_timestamp()>=p.sales_open_at
        AND statement_timestamp()<p.sales_close_at) AS "salesOpen"
    FROM public_performances p WHERE p.event_id=$1 AND ($2::uuid IS NULL OR (p.starts_at,p.id)>(
      SELECT starts_at,id FROM public_performances WHERE id=$2 AND event_id=$1
    ))
    ORDER BY p.starts_at,p.id LIMIT $3`, [eventId, cursor, limit+1]);
  return page(rows, limit);
}

// Show recent availability from the redacted view. Booking will recheck the
// inventory row under a lock, even when this response says it is available.
export async function seats(db, performanceId, { cursor, limit, section }) {
  // The version must describe exactly the prices returned, even if the
  // catalog changes during a read. Use one snapshot and one round trip.
  const { rows: [show] } = await db.query({
    name:'public-seats-v1',
    text:`
    SELECT p.price_version, COALESCE((
      SELECT json_agg(v ORDER BY v.id)
      FROM (
        SELECT seat_id AS id, section, row_label AS "row", seat_label AS label,
          accessible, tier, price_minor AS "priceMinor", currency, available
        FROM ticketing.public_inventory WHERE performance_id=$1 AND ($2::uuid IS NULL OR seat_id>$2)
          AND ($3::text IS NULL OR section=$3)
        ORDER BY seat_id LIMIT $4
      ) v
    ),'[]'::json) AS items
    FROM ticketing.public_performances p WHERE p.id=$1`,
    values:[performanceId, cursor, section, limit+1]
  });
  if (!show) return undefined;
  return { ...page(show.items, limit), priceVersion:show.price_version };
}

// Only fetch row geometry when the host opens an existing hall.
export async function planRows(db,hostId,mapId) {
  const {rows}=await db.query(`
    SELECT s.section,s.row_label AS label,count(*)::int AS count,
      coalesce(array_agg(s.seat_label ORDER BY s.seat_label) FILTER (WHERE s.accessible),'{}') AS accessible
    FROM seats s JOIN seat_maps m ON m.id=s.map_id JOIN halls h ON h.id=m.hall_id
    JOIN venues v ON v.id=h.venue_id JOIN hosts org ON org.id=v.host_id
    JOIN host_members hm ON hm.host_id=org.id AND hm.user_id=actor_id()
    WHERE s.map_id=$2 AND org.id=$1 AND org.status<>'suspended'
    GROUP BY s.section,s.row_label ORDER BY s.section,s.row_label`,[hostId,mapId]);
  return rows.length?{rows}:undefined;
}

// Only group identical guest requests already waiting when the read starts.
// Remove the group BEFORE dispatch so no later request inherits an older
// inventory snapshot. Nothing survives as a cached availability response.
export function seatReader(pool) {
  const queued=new Map();
  return (performanceId,query)=>{
    const key=JSON.stringify([performanceId,query.cursor,query.section,query.limit]);
    if (queued.has(key)) return queued.get(key);
    if (queued.size>=64) return seats(pool,performanceId,query);
    const result=new Promise((resolve,reject)=>{
      setImmediate(()=>{
        queued.delete(key);
        seats(pool,performanceId,query).then(resolve,reject);
      });
    });
    queued.set(key,result);
    return result;
  };
}
