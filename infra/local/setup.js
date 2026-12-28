// Local Compose only. Never change the password of an existing database role.
import {prepareLocalEnv} from './environment.js';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {migrate,grantRuntime,seed} from '../../db/postgres/cli.js';

async function connect(connectionString, setting) {
  const client = new pg.Client({connectionString, connectionTimeoutMillis: 5000});
  try {
    await client.connect();
    return client;
  } catch (error) {
    if (error.code === '28P01') {
      throw Error('PostgreSQL rejected ' + setting + '. Restore the original credentials for this volume. See docs/auth.md.');
    }
    throw error;
  }
}

const payments = process.argv.includes('--payments');
const discovery = process.argv.includes('--discovery');
const {env, password} = prepareLocalEnv('.env',process.env,discovery,payments);
const services = discovery ? ['-f','infra/local/discovery.compose.yml'] : [];
if (!process.argv.includes('--services-running')) execFileSync('docker', [
  'compose','--env-file','.env','-f','infra/local/postgres.compose.yml',...services,'up','-d','--wait'
], {
  stdio: 'inherit', env: { ...process.env, LOCAL_DB_PASSWORD: env.LOCAL_DB_PASSWORD }
});
const db=await connect(env.MIGRATION_DATABASE_URL, 'LOCAL_DB_PASSWORD');
try {
  await migrate(db);
  if(!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_api'")).rowCount)
    await db.query('CREATE ROLE ticketing_api NOLOGIN');
  await grantRuntime(db,'ticketing_api');
  await seed(db);
  if (process.argv.includes('--booking')) {
    await db.query('BEGIN');
    await db.query('SET LOCAL search_path=ticketing,pg_catalog');
    await db.query(await readFile(new URL('../../db/postgres/seeds/booking.sql',import.meta.url),'utf8'));
    await db.query('COMMIT');
  }
  if (payments) {
    const password=decodeURIComponent(new URL(env.PAYMENT_DATABASE_URL).password);
    if (!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_payments'")).rowCount)
      await db.query('CREATE ROLE ticketing_payments LOGIN PASSWORD '+pg.escapeLiteral(password));
    await grantRuntime(db,'ticketing_payments','payments');
  }
  if (!discovery && env.SEARCH_DATABASE_URL &&
      (await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_search'")).rowCount)
    await grantRuntime(db,'ticketing_search',true);
  if (discovery) {
    const password=decodeURIComponent(new URL(env.SEARCH_DATABASE_URL).password);
    if (!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_search'")).rowCount) {
      await db.query('CREATE ROLE ticketing_search LOGIN PASSWORD '+pg.escapeLiteral(password));
    }
    await grantRuntime(db,'ticketing_search',true);
  }
  if (discovery || process.argv.includes('--catalog')) {
    const sql = await readFile(new URL('../../db/postgres/seeds/discovery.sql',import.meta.url),'utf8');
    await db.query('BEGIN');
    await db.query('SET LOCAL search_path=ticketing,pg_catalog');
    await db.query(sql);
    await db.query('COMMIT');
  }
  if(!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_web'")).rowCount) {
    await db.query('CREATE ROLE ticketing_web LOGIN IN ROLE ticketing_api PASSWORD '+pg.escapeLiteral(password));
  }
} finally { await db.end(); }
const web=await connect(env.DATABASE_URL, 'DATABASE_URL');
try { await web.query('SELECT * FROM ticketing.auth_user(NULL)'); }
finally { await web.end(); }
console.log(discovery ? 'Local catalog ready.' : 'Local database ready. Run npm start.');
