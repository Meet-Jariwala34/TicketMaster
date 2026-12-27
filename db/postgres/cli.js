import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import pg from 'pg';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

async function transaction(db, operation) {
  await db.query('BEGIN');
  try {
    await db.query("SET LOCAL lock_timeout = '10s'");
    await db.query("SET LOCAL search_path = pg_catalog, ticketing");
    const result = await operation();
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

export async function migrate(db) {
  const files = (await readdir(new URL('migrations/', import.meta.url)))
    .filter(name => name.endsWith('.sql')).sort();
  return transaction(db, async () => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('ticketing.migrations'))");
    await db.query('CREATE SCHEMA IF NOT EXISTS ticketing');
    await db.query('SET LOCAL search_path = ticketing, pg_catalog');
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await db.query('SELECT name,checksum FROM schema_migrations ORDER BY name');
    if (rows.length > files.length) throw Error('Missing applied migration');
    const applied = [];
    for (const [i, name] of files.entries()) {
      if (!name.startsWith(String(i + 1).padStart(3, '0') + '_')) throw Error('Migration sequence error at ' + name);
      const sql = await read('migrations/' + name);
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (rows[i]) {
        if (rows[i].name !== name || rows[i].checksum !== checksum) throw Error('Applied migration differs at ' + name);
        continue;
      }
      await db.query(sql);
      await db.query('INSERT INTO schema_migrations (name,checksum) VALUES ($1,$2)', [name,checksum]);
      applied.push(name);
    }
    return applied;
  });
}

export async function grantRuntime(db, name, worker = false) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name ?? '') || name === 'public') throw Error('Invalid DB_RUNTIME_ROLE');
  await transaction(db, async () => {
    const { rows } = await db.query(`SELECT 1 FROM pg_roles r WHERE r.rolname = $1
      AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb)
      AND NOT pg_has_role(r.oid, (SELECT nspowner FROM pg_namespace WHERE nspname='ticketing'), 'MEMBER')`, [name]);
    if (!rows.length) throw Error('Expected an existing unprivileged role separate from the schema owner');
    await db.query((await read(worker === "payments" ? "payment-grants.sql" : worker ? 'search-grants.sql' : 'runtime-grants.sql')).replaceAll(':runtime', '"' + name + '"'));
  });
}

export async function seed(db) {
  return transaction(db, async () => {
    await db.query('SET LOCAL search_path = ticketing, pg_catalog');
    await db.query(await read('seeds/demo.sql'));
  });
}

async function main() {
  const action = process.argv[2];
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw Error('Set MIGRATION_DATABASE_URL for the target database');
  const db = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    if (action === 'migrate') console.log('Applied migrations', await migrate(db));
    else if (action === 'grant') await grantRuntime(db, process.env.DB_RUNTIME_ROLE);
    else if (action === "grant-payments") await grantRuntime(db,process.env.DB_PAYMENT_ROLE,"payments");
    else if (action === "grant-search") await grantRuntime(db,process.env.DB_SEARCH_ROLE,true);
    else if (action === 'seed') {
      const {rows:[{name}]} = await db.query('SELECT current_database() AS name');
      if (!name.endsWith('_dev') && !name.endsWith('_test')) throw Error('Use a database ending in _dev or _test for demo data');
      await seed(db);
    } else throw Error('Expected migrate, grant or seed');
  } finally {
    await db.end();
  }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
