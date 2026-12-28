import { child } from '@ticketing/platform/telemetry/tracing.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Problem } from '@ticketing/identity';
import { SearchError } from '@ticketing/discovery';
import { parse } from '../../middleware/input.js';

const name = z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/).toLowerCase();
const tokens = name.transform(value=>value.match(/[\p{L}\p{N}]+/gu) || [])
  .pipe(z.array(z.string().max(60)).min(1).max(8)).optional().default([]);
const number = z.string().regex(/^(0|[1-9]\d{0,9})$/).transform(Number);
const currencies = new Set(Intl.supportedValuesOf('currency'));
const query = z.strictObject({
  q:tokens, host:tokens, hostId:z.uuid().toLowerCase().optional(),
  city:name.optional(), category:name.optional(), date:z.iso.date().refine(v=>!v.startsWith('0000')).optional(),
  minPriceMinor:number.optional(),maxPriceMinor:number.optional(),
  currency:z.string().toUpperCase().refine(v=>currencies.has(v),'Unsupported currency').optional(),
  sort:z.enum(['soonest','trending']).default('soonest'),
  limit:number.pipe(z.int().min(1).max(50)).default(12),
  cursor:z.string().max(8192).regex(/^[\w-]+\.[\w-]+$/).optional()
}).refine(q=>(q.minPriceMinor ?? 0)<=(q.maxPriceMinor ?? Infinity),
  {path:['maxPriceMinor'],message:'Maximum must be at least the minimum'})
  .transform(q=>{
    if (!q.currency && (q.minPriceMinor!==undefined || q.maxPriceMinor!==undefined)) q.currency='INR';
    return q;
  });

export function browse(service) {
  const router = Router();
  const limit = rateLimit({windowMs:60000,limit:300,standardHeaders:'draft-8',legacyHeaders:false,
    handler:()=>{throw new Problem(429,'RATE_LIMITED')}});
  router.get('/events',limit,async(req,res)=>{
    try {
      const page = await child('discovery.search',()=>service.search(parse(query,req.query)));
      res.set({'X-Search-Source':page.source,'X-Search-Cache':page.cache});
      res.json(page);
    } catch (error) {
      if (error instanceof SearchError) throw new Problem(error.status,error.message);
      throw error;
    }
  });
  return router;
}
