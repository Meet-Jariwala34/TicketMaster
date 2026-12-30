import {createHash} from 'node:crypto';
import { command, page } from '@ticketing/platform/postgres/index.js';

export const createHost = (db, profile) =>
  command(db, 'SELECT create_host($1) AS result', [profile]);
export const updateHost = (db, hostId, profile) =>
  command(db, 'SELECT update_host($1,$2) AS result', [hostId, profile]);

// host_members is restricted by RLS to the current actor's own memberships.
const profile = `SELECT h.id, h.name, h.kind, h.status, h.bio, h.logo_asset_id AS "logoAssetId", m.role
  FROM hosts h JOIN host_members m ON h.id=m.host_id WHERE m.user_id=actor_id()`;

export async function myHosts(db, { cursor, limit }) {
  const { rows } = await db.query(profile + `
    AND ($1::uuid IS NULL OR h.id>$1) ORDER BY h.id LIMIT $2`, [cursor, limit+1]);
  return page(rows, limit);
}

export async function myHost(db, hostId) {
  const { rows } = await db.query(profile + ' AND h.id=$1', [hostId]);
  return rows[0];
}

export async function setRole(db, hostId, userId, role) {
  await db.query('SELECT manage_member($1,$2,$3)', [hostId, userId, role]);
  return { userId, role };
}

export async function members(db, hostId, { cursor, limit }) {
  const { rows } = await db.query('SELECT * FROM list_members($1,$2,$3)', [hostId, cursor, limit+1]);
  return page(rows, limit, 'userId');
}

export const eventReport = (db, hostId, eventId) =>
  command(db, 'SELECT host_event_report($1,$2) AS result', [hostId, eventId]);

export async function bookings(db, hostId, performanceId, {cursor,limit}) {
  const {rows} = await db.query('SELECT * FROM host_booking_amounts($1,$2,$3,$4)',
    [hostId,performanceId,cursor,limit+1]);
  return page(rows,limit);
}

export async function overview(db, hostId) {
  const host = await myHost(db,hostId);
  if (!host || host.status==='suspended') return undefined;
  const {rows:[totals]} = await db.query(`
    SELECT count(*) FILTER (WHERE status='draft')::int drafts,
      count(*) FILTER (WHERE status='published')::int published,
      (SELECT count(*)::int FROM venues WHERE host_id=$1) venues
    FROM events WHERE host_id=$1 AND EXISTS (
      SELECT FROM host_members WHERE host_id=$1 AND user_id=actor_id()
    )`,[hostId]);
  return totals;
}

// Compare the exact issued credential via the unique digest already stored at checkout.
export function admission(db,hostId,performanceId,code) {
  const proof=code===undefined?null:createHash('sha256').update(code).digest();
  return command(db,'SELECT admission($1,$2,$3) AS result',[hostId,performanceId,proof]);
}
