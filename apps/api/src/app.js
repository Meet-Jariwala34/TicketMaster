import { administration } from './routes/administration.js';
import { configuration } from '@ticketing/payments';
import { webhook } from './routes/commerce/payments.js';
import express from 'express';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { identity, Problem } from '@ticketing/identity';
import { security } from './middleware/security.js';
import { routes } from './routes/auth/index.js';
import { discovery } from '@ticketing/discovery';
import { savedEvents } from './routes/browse/favorites.js';
import { browse } from './routes/browse/index.js';
import { commerce } from './routes/commerce/index.js';
import { management } from './routes/management/index.js';

export async function createApp({pool,origin,secret,deliver,localPreview=false,searchEnv={},paymentEnv={},log=entry=>console.log(JSON.stringify(entry))}) {
  const app=express();
  const search=discovery({pool,secret,env:searchEnv,log});
  app.locals.closeSearch=search.close;
  const auth=await identity(pool);
  const guard=security({origin,secret});
  app.disable('x-powered-by');
  app.use(helmet({strictTransportSecurity:origin.startsWith('https://')?undefined:false}));
  app.use((req,res,next)=>{
    req.id=randomUUID();
    const start=performance.now();
    res.set({'X-Request-Id':req.id,'Cache-Control':'no-store'});
    res.on('finish',()=>log({event:'request',requestId:req.id,method:req.method,
      route:req.route?.path||'unmatched',status:res.statusCode,ms:Math.round(performance.now()-start)}));
    next();
  });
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
  if (payments) app.use('/api/v1/webhooks',webhook(pool,payments));
  app.use('/api/v1',cookieParser(),guard.middleware,express.json({limit:'16kb'}),routes(auth,guard,deliver,log),
    browse(search),administration(pool,auth,deliver),management(pool,auth),commerce(pool,auth,payments));
  app.use('/api/v1/me/favorites',savedEvents(pool,auth));
  app.use(()=>{throw new Problem(404,'NOT_FOUND')});
  app.use((err,req,res,next)=>{
    if (res.headersSent) return next(err);
    const problem=err instanceof Problem?err:
      err.type==='entity.too.large'?new Problem(413,'BODY_TOO_LARGE'):
      err.type==='entity.parse.failed'?new Problem(400,'INVALID_JSON'):
      new Problem(503,'SERVICE_UNAVAILABLE');
    if (problem.status>=500) log({event:'error',requestId:req.id,code:err.code||problem.message});
    res.status(problem.status).json({error:problem.message,fields:problem.fields,requestId:req.id});
  });
  return app;
}
