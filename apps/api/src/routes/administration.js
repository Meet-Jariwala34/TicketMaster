import { createHash, randomInt } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Problem } from '@ticketing/identity';
import { page, withActor } from '@ticketing/platform/postgres/index.js';
import { request, codeDigest, report, hostSales } from '@ticketing/admin/index.js';
import { signedIn } from '../middleware/security.js';
import { parse } from '../middleware/input.js';

const text = (max,min=1) => z.string().trim().min(min).max(max).refine(s=>!s.includes('\0'));
const id = z.uuid();
const currency = z.string().regex(/^[A-Z]{3}$/);
const reason = text(500,5);
const date = z.iso.date().refine(s=>s>='1900-01-01' && s<'9999-12-31');
const period = z.strictObject({from:date,to:date,currency});
const time = z.iso.datetime({offset:true});
const create = {
  users:z.strictObject({name:text(120),email:z.string().trim().toLowerCase().max(320).email(),reason}),
  hosts:z.strictObject({name:text(160),kind:z.enum(['organization','individual']),ownerId:id,reason}),
  events:z.strictObject({name:text(240),category:text(60),hostId:id,reason}),
  tasks:z.strictObject({name:text(200),dueAt:time.optional(),reason}),
  offers:z.strictObject({code:z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/),
    discountBps:z.int().min(1).max(10000),startsAt:time,endsAt:time,eventId:id.optional(),reason})
    .refine(o=>Date.parse(o.endsAt)>Date.parse(o.startsAt)),
  entries:z.strictObject({kind:z.enum(['fee','cost']),amountMinor:z.int().positive(),hostId:id,currency,reason})
};
const change = (max,actions,fields={}) => z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('rename'),name:text(max),reason,...fields}),
  z.strictObject({action:z.enum(actions),reason,...fields})
]);
const patch = {
  users:change(120,['suspend','restore','close']),
  hosts:change(160,['suspend','restore']),
  events:change(240,['pause','resume','archive'],{expectedVersion:z.int().positive()}),
  tasks:z.strictObject({action:z.enum(['done','cancelled']),reason})
};

function databaseProblem(error) {
  if (/^TM(400|401|403|404|409)$/.test(error.code) && /^[A-Z_]+$/.test(error.message))
    return new Problem(Number(error.code.slice(2)),error.message);
  if (error.code==='23505') return new Problem(409,'ALREADY_EXISTS');
  if (['23503','23514','22003','22007','22008','22P02','22P05'].includes(error.code))
    return new Problem(400,'INVALID_INPUT');
  return error;
}

export function administration(pool,auth,deliver) {
  const router=Router();
  const session=signedIn(auth);
  const throttle=limit=>rateLimit({windowMs:60000,limit,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{ throw new Problem(429,'RATE_LIMITED'); }});
  const sendLimit=throttle(8);
  const verifyLimit=throttle(20);
  router.use('/admin',session,throttle(100));
  function run(work,status=200) {
    return async (req,res)=>{
      try {
        const result=await withActor(pool,req.user.id,db=>
          work((section,data)=>request(db,req.tokens.access,section,data),req,db));
        if (result.denied) throw new Problem(403,'INVALID_CODE');
        if (result.accepted && req.staffCode) await deliver(req.user.email,req.staffCode,'admin');
        res.status(status).json(result);
      } catch (error) { throw databaseProblem(error); }
    };
  }
  router.post('/admin/challenge',sendLimit,run((call,req)=>{
    parse(z.strictObject({}),req.body ?? {});
    req.staffCode=String(randomInt(100000000)).padStart(8,'0');
    return call('challenge',{digest:codeDigest(req.tokens.access,req.staffCode)});
  },202));
  router.post('/admin/challenge/verify',verifyLimit,run((call,req)=>{
    const {code}=parse(z.strictObject({code:z.string().regex(/^\d{8}$/)}),req.body);
    return call('verify',{digest:codeDigest(req.tokens.access,code)});
  }));
  router.get('/admin/monitoring',run(async (call,req,db)=>{
    if (!req.user.roles.includes('admin')) throw new Problem(403,'FORBIDDEN');
    const key=createHash('sha256').update(req.tokens.access).digest();
    const {rows:[{health}]}=await db.query('SELECT admin_health($1) AS health',[key]);
    return req.app.locals.operations.snapshot(health);
  }));
  router.get('/admin/reports',run(async (call,req)=>{
    const filters=parse(period.extend({hostId:id.optional()}),req.query);
    return report(await call('reports',filters),filters);
  }));
  router.get('/admin/transactions',run(async (call,req)=>{
    const filters=parse(period.extend({
      hostId:id.optional(),cursor:id.optional(),
      limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(50)).default(15)
    }),req.query);
    return page(await call('reports',{...filters,transactions:true}),filters.limit);
  }));
  router.get('/hosts/:hostId/sales',session,throttle(60),run((call,req,db)=>
    hostSales(db,parse(id,req.params.hostId),parse(period,req.query))));
  for (const section of ['users','hosts','events','tasks','offers','audit']) {
    const schema=z.strictObject({
      cursor:(section==='audit'?z.string().regex(/^[1-9]\d{0,18}$/):id).optional(),
      limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(50)).default(20),
      q:text(120).optional()
    });
    router.get('/admin/'+section,run(async (call,req)=>{
      const data=parse(schema,req.query);
      return page(await call(section,data),data.limit);
    }));
  }
  for (const [section,schema] of Object.entries(create)) {
    router.post('/admin/'+section,run((call,req)=>{
      const data=parse(schema,req.body);
      if (section==='entries') data.key=parse(id,req.get('Idempotency-Key'));
      return call(section,{...data,action:'create'});
    },201));
  }
  for (const [section,schema] of Object.entries(patch)) {
    router.patch('/admin/'+section+'/:id',run((call,req)=>
      call(section,{...parse(schema,req.body),id:parse(id,req.params.id)})));
  }
  router.post('/admin/hosts/:id/verify',run((call,req)=>
    call('hosts',{id:parse(id,req.params.id),...parse(z.strictObject({reason}),req.body),action:'verify'})));
  return router;
}
