// Local Compose only. Never change the password of an existing database role.
import {randomBytes} from 'node:crypto';
import {existsSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {migrate,grantRuntime,seed} from '../../db/postgres/cli.js';

if(process.env.NODE_ENV==='production') throw Error('Local setup only');
const key=()=>randomBytes(32).toString('hex');
const url=(user,password,db)=>'postgresql://'+user+':'+encodeURIComponent(password)+'@127.0.0.1:5432/'+db;
if(!existsSync('.env')) {
  const password=process.env.LOCAL_DB_PASSWORD||key();
  if(!/^[a-zA-Z0-9_-]+$/.test(password))throw Error('Use the manual .env instructions with special characters');
  const vars={
    LOCAL_DB_PASSWORD:password,
    MIGRATION_DATABASE_URL:url('ticketing_owner',password,'ticketing_dev'),
    TEST_DATABASE_URL:url('ticketing_owner',password,'postgres'),
    DB_RUNTIME_ROLE:'ticketing_api',
    DATABASE_URL:url('ticketing_web',key(),'ticketing_dev'),
    SESSION_SECRET:key(),LOCAL_RESET_MAILBOX:'1',APP_ORIGIN:'http://127.0.0.1:3000',PORT:'3000'
  };
  writeFileSync('.env',Object.entries(vars).map(([k,v])=>k+'='+v).join('\n')+'\n',{flag:'wx',mode:0o600});
}
process.loadEnvFile('.env');
const env=process.env;
const dev=url('ticketing_owner',env.LOCAL_DB_PASSWORD,'ticketing_dev');
if(!env.LOCAL_DB_PASSWORD || env.MIGRATION_DATABASE_URL!==dev ||
   !env.DATABASE_URL || env.DB_RUNTIME_ROLE!=='ticketing_api' || env.SESSION_SECRET?.length<32 || !env.SESSION_SECRET)
  throw Error('Existing settings preserved. See docs/auth.md for local Compose settings.');
const password=decodeURIComponent(new URL(env.DATABASE_URL).password);
if(password.length<24 || env.DATABASE_URL!==url('ticketing_web',password,'ticketing_dev'))
  throw Error('Expected a local ticketing_web URL with a strong password. See docs/auth.md.');
execFileSync('docker',['compose','--env-file','.env','-f','infra/local/postgres.compose.yml','up','-d','--wait'],{stdio:'inherit'});
const db=new pg.Client({connectionString:dev});
await db.connect();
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
const web=new pg.Client({connectionString:env.DATABASE_URL});
await web.connect();
try { await web.query('SELECT * FROM ticketing.auth_user(NULL)'); }
finally { await web.end(); }
console.log('Local database ready. Run npm start.');
