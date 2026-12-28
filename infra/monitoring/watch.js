import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {serviceUrl} from '../../packages/platform/telemetry/tracing.js';

export function watcher(env,log=event=>console.log(JSON.stringify(event))) {
  const origin=serviceUrl(env.MONITOR_ORIGIN || env.APP_ORIGIN || 'http://127.0.0.1:'+(env.PORT||3000));
  const url=new URL('/health/ready',origin);
  const hook=env.ALERT_WEBHOOK_URL?serviceUrl(env.ALERT_WEBHOOK_URL):null;
  let failures=0,alerting=false;
  return async function check() {
    let ready=false;
    try {
      const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
      ready=res.ok && (await res.json()).status==='ready';
    } catch { /* Abort, invalid responses and network errors count as failures. */ }
    failures=ready?0:failures+1;
    log({event:'probe',ready,failures});
    if((!alerting && failures>=3) || (alerting && ready)) {
      const event={event:ready?'recovered':'unavailable',service:'ticketing-api',at:new Date().toISOString()};
      log(event);
      if(hook) {
        try {
          const delivery=await fetch(hook,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
            headers:{'content-type':'application/json'},body:JSON.stringify(event)});
          await delivery.body?.cancel();
          if(!delivery.ok) throw Error();
        } catch {
          log({event:'notification_failed'});
          return ready; // Retry on the next probe while this condition persists.
        }
      }
      alerting=!ready;
    }
    return ready;
  };
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const check=watcher(process.env);
  if(process.argv.includes('--once')) process.exitCode=await check()?0:1;
  else for(;;) {await check();await wait(15000);}
}
