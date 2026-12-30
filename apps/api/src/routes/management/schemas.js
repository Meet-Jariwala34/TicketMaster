import { z } from 'zod';

const text = (max, min = 1) => z.string().trim().min(min).max(max).refine(
  value => !value.includes('\0'), 'Invalid character'
);
const asset = z.string().regex(/^[A-Za-z0-9_/-]{1,200}$/).nullable();
const distinct = values => new Set(values).size === values.length;
const nonEmpty = data => Object.keys(data).length > 0;
const positive = z.int().positive();
const numberParam = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(positive);

export const id = z.uuid();
export const list = z.strictObject({
  cursor: id.optional(),
  limit: numberParam.pipe(z.int().max(50)).default(20)
});
export const host = z.strictObject({
  name: text(160), kind: z.enum(['individual', 'organization']), bio: text(2000, 0).optional()
});
export const profile = z.strictObject({ bio: text(2000, 0), logoAssetId: asset })
  .partial().refine(nonEmpty, 'Provide a profile field');
export const review = z.strictObject({ reason: text(500, 5) });
export const member = z.strictObject({ role: z.enum(['viewer', 'editor', 'finance', 'gate']) });

const row = z.strictObject({
  section: text(50), label: text(12), count: positive.max(200),
  accessible: z.array(positive).max(200).default([])
}).refine(r => distinct(r.accessible) && r.accessible.every(n => n <= r.count),
  { path: ['accessible'], message: 'Use distinct seat numbers within this row' });
export const hall = z.strictObject({
  name: text(120),
  rows: z.array(row).min(1).max(100)
    .refine(rows => distinct(rows.map(r => JSON.stringify([r.section, r.label]))), 'Duplicate section and row')
    .refine(rows => rows.reduce((n,r) => n+r.count, 0) <= 5000, 'Maximum 5000 seats per plan')
});
const address = {
  name: text(160), address: text(300), city: text(120),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  timeZone: text(80).refine(zone => {
    try { new Intl.DateTimeFormat('en', {timeZone: zone}); return true; }
    catch { return false; }
  }, 'Use an IANA time zone')
};
export const venue = z.strictObject({ ...address, hall });
export const venuePatch = z.strictObject(address).partial().refine(nonEmpty, 'Provide a venue field');

export const event = z.strictObject({
  title: text(240), category: text(60), description: text(4000, 0).optional(),
  posterAssetId: asset.optional(),
  metadata: z.strictObject({
    performers: z.array(text(120)).max(40).optional(),
    genre: text(60).optional(), language: text(60).optional(), ageRating: text(20).optional(),
    durationMinutes: positive.max(1440).optional()
  }).optional()
});
export const version = z.strictObject({ expectedVersion: positive });
export const deleteVersion = z.strictObject({ expectedVersion: numberParam });
export const eventPatch = event.partial().extend(version.shape)
  .refine(data => Object.keys(data).length > 1, 'Include a change alongside expectedVersion');

const timestamp = z.iso.datetime({offset: true});
const currencies = new Set(Intl.supportedValuesOf('currency'));
export const performance = version.extend({
  mapId: id,
  startsAt: timestamp, endsAt: timestamp, salesOpenAt: timestamp, salesCloseAt: timestamp,
  currency: z.string().refine(value => currencies.has(value), 'Use a supported uppercase currency code'),
  tiers: z.array(z.strictObject({ section: text(50), priceMinor: z.int().min(0).max(1_000_000_000) }))
    .min(1).max(100).refine(tiers => distinct(tiers.map(t => t.section)), 'Use one price per section')
}).superRefine((data,ctx)=>{
  const start=Date.parse(data.startsAt),end=Date.parse(data.endsAt);
  const opens=Date.parse(data.salesOpenAt),closes=Date.parse(data.salesCloseAt);
  const invalid=(field,message)=>ctx.addIssue({code:'custom',path:[field],message});
  if(start<=Date.now()) invalid('startsAt','Choose a future start time');
  if(end<=start) invalid('endsAt','End the performance after it starts');
  if(opens>=start) invalid('salesOpenAt','Open sales before the performance starts');
  else if(opens>=closes) invalid('salesOpenAt','Open sales before closing');
  if(closes>start) invalid('salesCloseAt','Close sales by the start of the performance');
  else if(closes<=Date.now()) invalid('salesCloseAt','Choose a future closing time');
});
export const seatList = list.extend({
  section: text(50).optional(), limit: numberParam.pipe(z.int().max(200)).default(100)
});

export const admission=z.strictObject({
  code:z.string().trim().regex(/^tm1\.[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/)
});
