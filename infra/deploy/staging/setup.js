import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {migrate,grantRuntime,seed} from '../../../db/postgres/cli.js';

const env=process.env;
if(env.NODE_ENV!=='staging' || !env.STAGE_OWNER) throw Error('Run inside the local staging project');
const db=new pg.Client({host:'postgres',database:'ticketing_stage',user:'stage_owner',password:env.STAGE_OWNER,
  connectionTimeoutMillis:5000});
await db.connect();
try {
  await migrate(db);
  for(const [name,password,worker] of [
    ['stage_api',env.STAGE_API,false],['stage_payment',env.STAGE_PAYMENT,'payments'],['stage_search',env.STAGE_SEARCH,true]
  ]) {
    if(!/^[a-f0-9]{64}$/.test(password)) throw Error('Invalid staging role secret');
    if(!(await db.query('SELECT FROM pg_roles WHERE rolname=$1',[name])).rowCount)
      await db.query('CREATE ROLE '+name+' LOGIN PASSWORD '+pg.escapeLiteral(password));
    await grantRuntime(db,name,worker);
  }
  await seed(db);
  await db.query('BEGIN');
  await db.query('SET LOCAL search_path=ticketing,pg_catalog');
  await db.query(await readFile('db/postgres/seeds/booking.sql','utf8'));
  await db.query(await readFile('db/postgres/seeds/discovery.sql','utf8'));
  await db.query('COMMIT');
  console.log('Isolated staging database ready');
} finally {await db.end();}
