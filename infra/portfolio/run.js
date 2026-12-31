// This entrypoint always creates disposable storage. Never accept an external DB.
import {mkdtemp,readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import pg from 'pg';
import {migrate,grantRuntime,seed} from '../../db/postgres/cli.js';

const origin=new URL(process.env.RENDER_EXTERNAL_URL).origin;
if (!origin.startsWith('https://')) throw Error('HTTPS demo origin required');
const dir=await mkdtemp('/tmp/portfolio-');
const data=dir+'/db';
const key=()=>randomBytes(32).toString('hex');
const url=role=>'postgresql://'+role+'@localhost/postgres?host='+dir;
const control=(...args)=>execFileSync('pg_ctl',['-D',data,...args],{stdio:'inherit'});
// The socket lives inside a private 0700 directory. No database TCP listener.
execFileSync('initdb',['-D',data,'-U','postgres','--no-sync','--locale=C','-E','UTF8','-A','trust']);
control('-l',dir+'/postgres.log','-o',"-k "+dir+" -c listen_addresses='' -c shared_buffers=16MB -c max_connections=24 -c work_mem=1MB",'start');
const children=[];
let stopping=false;
function stop(code) {
  if (stopping) return;
  stopping=true;
  for (const child of children) child.kill('SIGTERM');
  control('-m','fast','stop');
  process.exit(code);
}
process.once('SIGTERM',()=>stop(0));
process.once('SIGINT',()=>stop(0));
try {
  const db=new pg.Client({connectionString:url('postgres')});
  await db.connect();
  await migrate(db);
  await db.query('CREATE ROLE demo_api LOGIN; CREATE ROLE demo_worker LOGIN');
  await grantRuntime(db,'demo_api');
  await grantRuntime(db,'demo_worker','payments');
  await seed(db);
  await db.query('SET search_path=ticketing,pg_catalog');
  for (const file of ['db/postgres/seeds/booking.sql','db/postgres/seeds/discovery.sql','infra/portfolio/demo.sql'])
    await db.query(await readFile(file,'utf8'));
  await db.end();
  const common={NODE_ENV:'production',PORTFOLIO:'1',APP_ORIGIN:origin,
    PAYMENT_MODE:'local',TICKET_SIGNING_SECRET:key(),LOCAL_PAYMENT_WEBHOOK_SECRET:key()};
  function launch(file,env) {
    const child=spawn(process.execPath,[file],{stdio:'inherit',env:{...common,...env}});
    children.push(child);
    child.once('exit',()=>stop(1));
  }
  launch('apps/worker/src/payments.js',{PAYMENT_DATABASE_URL:url('demo_worker')});
  launch('apps/api/src/server.js',{DATABASE_URL:url('demo_api'),SESSION_SECRET:key(),PORT:process.env.PORT||'10000'});
} catch(error) {
  console.error(error.message);
  stop(1);
}
