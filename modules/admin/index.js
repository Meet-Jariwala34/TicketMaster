import { createHash } from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest();
export const codeDigest = (access,code) => digest(access + ':' + code).toString('hex');

export async function request(db, access, section, data) {
  const { rows } = await db.query('SELECT ticketing.staff_request($1,$2,$3) AS result',
    [digest(access),section,data]);
  return rows[0].result;
}

export async function hostSales(db, hostId, data) {
  const { rows } = await db.query('SELECT ticketing.host_sales($1,$2) AS result',[hostId,data]);
  return report(rows[0].result,{...data,hostId},false);
}

export function report(days, filters, internal=true) {
  const keys = ['sales','refunds','chargebacks','net','payouts','face','coupons','commission','hostNet'];
  if (internal) keys.push('fees','costs','adjustments','profit','tax','earnings','transactions');
  const totals = Object.fromEntries(keys.map(key =>
    [key,days.reduce((sum,row)=>sum+BigInt(row[key]),0n).toString()]));
  return {...filters,totals,days};
}
