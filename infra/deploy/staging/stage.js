import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync,unlinkSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';

const action=process.argv[2];
const file='.stage/vars', manifest='.stage/active.json';
const command=['compose','--project-name','ticketmaster-stage','--env-file',file,'-f','infra/deploy/staging/compose.yml'];
const names=['STAGE_OWNER','STAGE_API','STAGE_SEARCH','STAGE_PAYMENT','STAGE_SESSION','STAGE_SIGNING','STAGE_WEBHOOK'];
const defaults={browse:2,booking:2,payment:1,indexer:1};
const services=['browse','booking','payment','indexer','gateway'];
mkdirSync('.stage',{recursive:true,mode:0o700});
if (!existsSync(file)) {
  if(existsSync(manifest) || !['up','config'].includes(action)) throw Error('Missing .stage/vars. Start with npm run stage:up or restore the staging secrets.');
  const port=process.env.STAGE_PORT || '8010';
  if (!/^\d{4,5}$/.test(port) || Number(port)<1024 || Number(port)>65535) throw Error('Invalid STAGE_PORT');
  const vars=names.map(k=>k+'='+randomBytes(32).toString('hex'));
  writeFileSync(file,[...vars,'STAGE_PORT='+port,''].join('\n'),{flag:'wx',mode:0o600});
}
const settings=parseEnv(readFileSync(file,'utf8'));
if(names.some(name=>!/^[0-9a-f]{64}$/.test(settings[name])) || !/^\d{4,5}$/.test(settings.STAGE_PORT))
  throw Error('Invalid staging settings');
const origin='http://127.0.0.1:'+settings.STAGE_PORT;
const previous=existsSync(manifest)?JSON.parse(readFileSync(manifest)):null;
const image=tag=>'ticketmaster-stage:'+tag;
const docker=(args,options={})=>execFileSync('docker',args,{stdio:'inherit',...options});
function compose(state,...args) {
  if(!/^[a-z0-9-]{1,50}$/.test(state.tag)) throw Error('Invalid image tag');
  docker([...command,...args],{env:{...process.env,...settings,STAGE_RELEASE:state.tag,
    STAGE_BROWSE:state.browse,STAGE_BOOKING:state.booking,STAGE_PAYMENT_COUNT:state.payment,STAGE_INDEXERS:state.indexer}});
}
function store(state) {
  writeFileSync(manifest+'.next',JSON.stringify(state,null,2)+'\n');
  renameSync(manifest+'.next',manifest);
}
async function request(state,path,pool) {
  const result=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(result.status,200,path);
  assert.equal(result.headers.get('x-stage-release'),state.tag);
  assert.equal(result.headers.get('x-stage-pool'),pool);
  return result;
}
async function verify(state) {
  for(let n=0;n<25;n++) {
    try {
      const ready=await request(state,'/health/ready','transactions');
      assert.equal((await ready.json()).status,'ready');
      const catalog=await request(state,'/api/v1/events?q=echo+harbor','catalog');
      const page=await catalog.json();
      assert.ok(page.items.some(e=>e.id.endsWith('000000000060')),'Missing staging fixture');
      const html=await (await request(state,'/local/discover/','catalog')).text();
      const asset=html.match(/src="(\/local\/discover\/assets\/[^"]+\.js)"/)?.[1];
      if(!html.includes('id="root"') || !asset) throw Error('Broken web bundle');
      const script=await request(state,asset,'catalog');
      assert.ok((await script.text()).length>1000);
      console.log('Verified '+state.tag+' at '+origin+'/local/discover/');
      return;
    } catch(error) {
      if(error.message==='Broken web bundle' || n===24) throw error;
      await wait(1000);
    }
  }
}
const start=(state,...names)=>compose(state,'up','-d','--wait','--wait-timeout','180',...names);
const backup=(state,mode)=>compose(state,'run','--rm','--no-deps','-T','backup','sh','/stage.sh',mode);
async function activate(state) {
  try {
    start(state,...services);
    await verify(state);
    store(state);
  } catch(error) {
    if (!previous) throw error;
    console.error('Candidate failed. Restoring release '+previous.tag);
    start(previous,...services);
    await verify(previous);
    throw error;
  }
}
async function main() {
  const state=previous || {...defaults,tag:'initial'};
  if(action==='logs') return compose(state,'logs','--tail','35','gateway','browse','booking','payment','indexer');
  if(action==='config') return compose(state,'config','--quiet');
  if(action==='up') {
    const next={...state,tag:'build-'+Date.now()};
    docker(['build','-f','infra/deploy/staging/Dockerfile','-t',image(next.tag),'.']);
    start(next,'postgres','elasticsearch','redis');
    if(previous) backup(previous,'now');
    compose(next,'run','--rm','--no-deps','-T','setup');
    start(next,'backup');
    return activate(next);
  }
  if(!previous && !['stop','status'].includes(action)) throw Error('No successful deployment. Run npm run stage:up');
  switch(action) {
    case 'check': {
      await verify(state);
      const {requests}=JSON.parse(readFileSync('tests/thunder/phase10-collection.json','utf8'));
      for(const item of requests) {
        assert.equal(item.method,'GET');
        const url=new URL(item.url.replace('{{baseUrl}}',origin));
        assert.equal(url.origin,origin);
        const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
        await res.body?.cancel();
        assert.equal(res.status,Number(item.tests[0].value),item.name);
        console.log(item.name,res.headers.get('x-stage-replica') || 'gateway');
      }
      return;
    }
    case 'status': return compose(state,'ps');
    case 'stop': return compose(state,'stop');
    case 'backup': return backup(state,'now');
    case 'restore-check': return backup(state,'verify');
    case 'load': {
      await verify(state);
      const {exercise}=await import('../../../tests/load/scenarios.js');
      return exercise({origin,release:state.tag,replicas:state,confirm:process.argv.includes('--confirm-one')});
    }
    case 'scale': {
      const next={...state};
      if(!process.argv[3]) throw Error('Example: npm run stage:scale -- browse=3 booking=2 payment=2 indexer=1');
      for(const arg of process.argv.slice(3)) {
        const pair=/^(browse|booking|payment|indexer)=([1-4])$/.exec(arg);
        if(!pair) throw Error('Choose 1–4 replicas per service');
        next[pair[1]]=Number(pair[2]);
      }
      return activate(next);
    }
    case 'rollback-test': {
      // A private image with a broken frontend exercises the real post-deploy check.
      await verify(state);
      const next={...state,tag:'drill-'+Date.now()};
      docker(['build','-t',image(next.tag),'-'],{stdio:['pipe','inherit','inherit'],
        input:'FROM '+image(state.tag)+'\nUSER root\nRUN echo broken > /srv/apps/web/dist/index.html\nUSER node\n'});
      await assert.rejects(activate(next),/Broken web bundle/);
      await verify(state);
      console.log('Previous application release restored after the failed smoke test.');
      return;
    }
    default: throw Error('Unknown staging command');
  }
}
const lock='.stage/operation.lock';
writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
try {await main();} finally {unlinkSync(lock);}
