import {portfolio} from './portfolio.js';
import {account} from './routes/account.js';
import { administration } from './routes/administration.js';
import { configuration } from '@ticketing/payments';
import { webhook } from './routes/commerce/payments.js';
import express from 'express';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { monitor } from '@ticketing/platform/telemetry/monitor.js';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { parse } from './middleware/input.js';
import { identity, Problem } from '@ticketing/identity';
import { security } from './middleware/security.js';
import { routes } from './routes/auth/index.js';
import { discovery } from '@ticketing/discovery';
import { savedEvents } from './routes/browse/favorites.js';
import { browse } from './routes/browse/index.js';
import { commerce } from './routes/commerce/index.js';
import { management } from './routes/management/index.js';

export async function createApp({pool,origin,secret,deliver,localPreview=false,searchEnv={},paymentEnv={},monitorEnv={},telemetry,log=entry=>console.log(JSON.stringify(entry))}) {
  const app=express();
  const search=discovery({pool,secret,env:searchEnv,log});
  app.locals.closeSearch=search.close;
  const auth=await identity(pool);
  const guard=security({origin,secret});
  app.disable('x-powered-by');
  app.use(helmet({strictTransportSecurity:origin.startsWith('https://')?undefined:false}));
  const ops=monitor({pool,log,env:monitorEnv,telemetry});
  app.locals.operations=ops;
  app.use(ops.middleware);
  if (monitorEnv.NODE_ENV==='staging' && monitorEnv.STAGE_CONTAINER==='1') {
    app.set('trust proxy',1);
    app.use((req,res,next)=>{
      res.set('X-Stage-Release',monitorEnv.APP_RELEASE);
      next();
    });
  }
  if (monitorEnv.NODE_ENV==='production') {
    // The listener is bound to loopback. Exactly one trusted proxy terminates TLS.
    app.set('trust proxy',1);
    app.use((req,res,next)=>{
      if (!req.secure && !['/health/live','/health/ready'].includes(req.path))
        throw new Problem(403,'HTTPS_REQUIRED');
      next();
    });
  }
  const demo=monitorEnv.PORTFOLIO==='1';
  if (demo) {
    app.use((req,res,next)=>{res.set('X-Robots-Tag','noindex, nofollow');next();});
    app.use(express.static(fileURLToPath(new URL('../../web/dist/',import.meta.url))));
  } else app.get('/metrics',ops.scrape);
  if (localPreview && origin.startsWith('http://127.0.0.1:')) {
    const preview = fileURLToPath(new URL('../../../infra/local/preview/', import.meta.url));
    app.use('/local/preview', express.static(preview, {etag:false}));
    app.use('/local/discover', express.static(fileURLToPath(new URL('../../web/dist/',import.meta.url))));
  }
  app.get('/health/live',(req,res)=>res.json({status:'ok'}));
  app.get('/health/ready',async(req,res)=>{
    await pool.query('SELECT * FROM ticketing.auth_user(NULL)');
    res.json({status:'ready'});
  });
  const payments=configuration(paymentEnv,origin);
  if (payments && !demo) app.use('/api/v1/webhooks',webhook(pool,payments));
  app.use('/api/v1',cookieParser(),guard.middleware,express.json({limit:'16kb'}),demo?portfolio(auth,guard,pool):[],routes(auth,guard,deliver,log),
    browse(search),administration(pool,auth,deliver),management(pool,auth),commerce(pool,auth,payments));
  app.post('/api/v1/telemetry/frontend',rateLimit({windowMs:60000,limit:15,legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED');}}),(req,res)=>{
    const {surface}=parse(z.strictObject({surface:z.enum(['discover','booking','admin','host'])}),req.body);
    ops.reportBrowser(surface,req);
    res.status(204).end();
  });
  app.use('/api/v1/me/account',account(pool,auth,guard));
  app.use('/api/v1/me/favorites',savedEvents(pool,auth));
  app.use(()=>{throw new Problem(404,'NOT_FOUND')});
  app.use((err,req,res,next)=>{
    if (res.headersSent) return next(err);
    const problem=err instanceof Problem?err:
      err.type==='entity.too.large'?new Problem(413,'BODY_TOO_LARGE'):
      err.type==='entity.parse.failed'?new Problem(400,'INVALID_JSON'):
      new Problem(503,'SERVICE_UNAVAILABLE');
    if (problem.status>=500) {
      res.locals.failure=problem.message;
      log({event:'error',requestId:req.id,traceId:req.traceId,code:problem.message});
    }
    res.status(problem.status).json({error:problem.message,fields:problem.fields,requestId:req.id});
  });
  return app;
}
