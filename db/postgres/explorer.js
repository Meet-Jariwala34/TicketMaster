import { readFile, writeFile } from 'node:fs/promises';

// Only called by the isolated test suite, before its disposable database is removed.
export async function snapshot(db) {
  const rows = async sql => (await db.query(sql)).rows;
  const tables = await rows(`SELECT table_name AS name, table_type='VIEW' AS view
    FROM information_schema.tables WHERE table_schema='ticketing'
    AND table_name <> 'schema_migrations' ORDER BY table_name`);
  const columns = await rows(`SELECT table_name AS name,column_name AS field,data_type AS type,
    is_nullable AS nullable FROM information_schema.columns WHERE table_schema='ticketing'
    ORDER BY ordinal_position`);
  const constraints = await rows(`SELECT c.relname AS name,pg_get_constraintdef(k.oid) AS rule,
    t.relname AS target FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
    LEFT JOIN pg_class t ON t.oid=k.confrelid WHERE c.relnamespace='ticketing'::regnamespace
    AND k.contype IN ('p','f','u','c') ORDER BY k.contype,k.conname`);
  const indexes = await rows("SELECT tablename AS name,indexdef AS rule FROM pg_indexes WHERE schemaname='ticketing' ORDER BY indexname");
  const seats = await rows(`SELECT to_char(p.starts_at AT TIME ZONE p.time_zone,'HH24:MI') AS starts,
    p.hall,p.venue,i.row_label||i.seat_label AS seat,s.state,i.price_minor,i.currency,
    s.performance_id,s.seat_id,s.hold_id,s.order_id,t.id AS ticket_id
    FROM public_inventory i JOIN public_performances p ON i.performance_id=p.id
    JOIN performance_seats s USING(performance_id,seat_id)
    LEFT JOIN tickets t ON t.order_id=s.order_id AND t.seat_id=s.seat_id
    ORDER BY starts,seat`);
  for (const t of tables) {
    if (!/^[a-z_]+$/.test(t.name)) throw Error('Unexpected relation');
    const fields = columns.filter(c=>c.name===t.name);
    t.columns=fields;
    t.rules=constraints.filter(c=>c.name===t.name);
    t.indexes=indexes.filter(c=>c.name===t.name);
    const safe=fields.map(c=>c.field).filter(k=>/^[a-z_]+$/.test(k) && !/digest|password|token|email|phone|payload|provider_key/.test(k));
    t.rows=safe.length ? await rows('SELECT '+safe.join(',')+' FROM ticketing.'+t.name+' LIMIT 120') : [];
  }
  const template=await readFile(new URL('./explorer.html',import.meta.url),'utf8');
  const data=JSON.stringify({tables,seats}).replaceAll('<','\\u003c');
  await writeFile(new URL('../../docs/database-explorer.html',import.meta.url), template.replace('/*DATA*/null',()=>data));
}
