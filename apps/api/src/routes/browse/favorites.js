import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Problem } from '@ticketing/identity';
import { favorite, favorites } from '@ticketing/engagement';
import { withActor } from '@ticketing/platform/postgres/index.js';
import { signedIn } from '../../middleware/security.js';
import { parse } from '../../middleware/input.js';

const list = z.strictObject({
  cursor:z.uuid().optional(),
  limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(50)).default(20)
});
export function savedEvents(pool,auth) {
  const router = Router();
  router.use(signedIn(auth));
  router.get('/',async (req,res)=>{
    const q = parse(list,req.query);
    res.json(await withActor(pool,req.user.id,db=>favorites(db,q)));
  });
  router.get('/:eventId',async(req,res)=>{
    const id=parse(z.uuid(),req.params.eventId);
    const result=await withActor(pool,req.user.id,db=>db.query(
      'SELECT FROM favorites WHERE user_id=actor_id() AND event_id=$1',[id]));
    res.json({saved:result.rowCount>0});
  });
  const limit = rateLimit({windowMs:60000,limit:40,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED')}});
  const set = saved => async (req,res)=>{
    const eventId = parse(z.uuid(),req.params.eventId);
    const result = await withActor(pool,req.user.id,db=>favorite(db,eventId,saved));
    if (!result) throw new Problem(404,'NOT_FOUND');
    res.json(result);
  };
  router.put('/:eventId',limit,set(true));
  router.delete('/:eventId',limit,set(false));
  return router;
}
