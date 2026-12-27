// Local Compose only. Never change the password of an existing database role.
import {prepareLocalEnv} from './environment.js';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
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

const {env, password} = prepareLocalEnv();
execFileSync('docker', ['compose', '--env-file', '.env', '-f', 'infra/local/postgres.compose.yml', 'up', '-d', '--wait'], {
  stdio: 'inherit', env: { ...process.env, LOCAL_DB_PASSWORD: env.LOCAL_DB_PASSWORD }
});
const db=await connect(env.MIGRATION_DATABASE_URL, 'LOCAL_DB_PASSWORD');
try {
  await migrate(db);
  if(!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_api'")).rowCount)
    await db.query('CREATE ROLE ticketing_api NOLOGIN');
  await grantRuntime(db,'ticketing_api');
  await seed(db);
  if(!(await db.query("SELECT FROM pg_roles WHERE rolname='ticketing_web'")).rowCount) {
    await db.query('CREATE ROLE ticketing_web LOGIN IN ROLE ticketing_api PASSWORD '+pg.escapeLiteral(password));
  }
} finally { await db.end(); }
const web=await connect(env.DATABASE_URL, 'DATABASE_URL');
try { await web.query('SELECT * FROM ticketing.auth_user(NULL)'); }
finally { await web.end(); }
console.log('Local database ready. Run npm start.');
