// Run the two development services together without a shell or platform-specific syntax.
import {spawn} from 'node:child_process';

if (['staging','production'].includes(process.env.NODE_ENV) || process.env.PAYMENT_MODE!=='local'
    || !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.APP_ORIGIN))
  throw Error('start:local requires the local simulator. For separate services use npm start and npm run payment:worker.');

const children=new Set();
let closing=false;
function stop(code) {
  if (closing) return;
  closing=true;
  process.exitCode=code;
  for (const child of children) child.kill('SIGTERM');
}
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>stop(0));
for (const file of ['apps/api/src/server.js','apps/worker/src/payments.js']) {
  const child=spawn(process.execPath,[file],{stdio:'inherit'});
  children.add(child);
  child.once('error',error=>{
    console.error(JSON.stringify({event:'local_start_failed',file,code:error.code}));
    stop(1);
  });
  child.once('exit',(code,signal)=>{
    children.delete(child);
    if (!closing) {
      console.error(JSON.stringify({event:'local_service_exited',file,code,signal}));
      stop(code || 1);
    }
  });
}
