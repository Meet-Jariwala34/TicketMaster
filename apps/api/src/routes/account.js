import {createHash} from 'node:crypto';
import {Router,raw} from 'express';
import {rateLimit} from 'express-rate-limit';
import sharp from 'sharp';
import {z} from 'zod';
import {Problem} from '@ticketing/identity';
import {profile,change,feed} from '@ticketing/engagement/account.js';
import {withActor} from '@ticketing/platform/postgres/index.js';
import {signedIn} from '../middleware/security.js';
import {parse} from '../middleware/input.js';

const tags=z.array(z.string().trim().min(1).max(60).toLowerCase()).max(20)
  .refine(values=>new Set(values).size===values.length);
const settings=z.strictObject({
  revision:z.int().nonnegative(),name:z.string().trim().min(1).max(120),
  phone:z.union([z.literal(''),z.string().regex(/^\+[1-9]\d{6,14}$/)]),
  city:z.string().trim().max(100),bio:z.string().trim().max(2000),
  birthday:z.union([z.literal(''),z.iso.date().refine(d=>d>='1900-01-01' && d<=new Date().toISOString().slice(0,10))]),
  interests:tags,genres:tags,languages:tags,personalized:z.boolean(),remember:z.boolean(),
  offers:z.boolean(),reminders:z.boolean()
});
const formats=['jpeg','png','webp'];
async function thumbnail(req) {
  if (!Buffer.isBuffer(req.body)) throw new Problem(415,'INVALID_PHOTO');
  try {
    const input=sharp(req.body,{limitInputPixels:16000000,failOn:'warning'});
    const {format,pages}=await input.metadata();
    if (!formats.includes(format) || !req.is('image/'+format) || pages>1) throw Error();
    return await input.rotate().resize(160,160,{fit:'cover'}).webp({quality:80}).toBuffer();
  } catch { throw new Problem(415,'INVALID_PHOTO'); }
}

export function account(pool,auth,guard) {
  const router=Router();
  const limit=n=>rateLimit({windowMs:60000,limit:n,keyGenerator:req=>req.user.id,legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED');}});
  router.use(signedIn(auth),limit(120));
  router.use((req,res,next)=>{
    req.run=async work=>{
      try {return await withActor(pool,req.user.id,work);}
      catch (e) {
        if (/^TM(400|401|404|409)$/.test(e.code)) throw new Problem(Number(e.code.slice(2)),e.message);
        throw e;
      }
    };
    next();
  });
  router.get('/',async(req,res)=>res.json(await req.run(profile)));
  router.put('/',async(req,res)=>{
    const data=parse(settings,req.body);
    res.json(await req.run(async db=>{
      await change(db,'save',data);
      return profile(db);
    }));
  });
  router.get('/photo',async(req,res)=>{
    const {rows:[row]}=await req.run(db=>db.query('SELECT photo FROM user_profiles WHERE user_id=actor_id()'));
    if (!row?.photo) throw new Problem(404,'NOT_FOUND');
    res.type('image/webp').send(row.photo);
  });
  router.put('/photo',limit(8),raw({type:formats.map(f=>'image/'+f),limit:'2mb',inflate:false}),async(req,res)=>{
    const photo=await thumbnail(req);
    await req.run(db=>change(db,'photo',null,photo));
    res.sendStatus(204);
  });
  router.delete('/photo',async(req,res)=>{
    await req.run(db=>change(db,'photo'));
    res.sendStatus(204);
  });
  router.get('/feed',async(req,res)=>res.json(await req.run(feed)));
  router.put('/recent/:id',async(req,res)=>{
    const id=parse(z.uuid(),req.params.id);
    await req.run(db=>change(db,'view',{id}));
    res.sendStatus(204);
  });
  router.delete('/recent',async(req,res)=>{
    await req.run(db=>change(db,'clear'));
    res.sendStatus(204);
  });
  async function sessions(req,res) {
    const key=createHash('sha256').update(req.tokens.access).digest();
    const id=req.params.id ? parse(z.uuid(),req.params.id) : null;
    const {rows:[row]}=await req.run(db=>db.query('SELECT customer_sessions($1,$2) AS items',[key,id]));
    res.json(row);
  }
  router.get('/sessions',sessions);
  router.delete('/sessions/:id',sessions);
  router.delete('/',limit(4),async(req,res)=>{
    const {password}=parse(z.strictObject({password:z.string().min(1).max(128),confirm:z.literal('DELETE')}),req.body);
    const expected=await auth.verifyPassword(req.user.email,password);
    await req.run(db=>db.query('SELECT customer_close($1)',[expected]));
    guard.clear(res);
    res.sendStatus(204);
  });
  return router;
}
