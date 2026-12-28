import { child } from '@ticketing/platform/telemetry/tracing.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Problem } from '@ticketing/identity';

export function security({origin,secret}) {
  const secure=origin.startsWith('https://');
  if (!secret || Buffer.byteLength(secret)<32) throw Error('SESSION_SECRET must have at least 32 bytes');
  if (new URL(origin).origin!==origin || (!secure && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)))
    throw Error('Use an HTTPS origin or local HTTP loopback');
  const options={httpOnly:true,secure,sameSite:'lax',path:'/'};
  const name=key=>(secure?'__Host-':'tm_')+key;
  function csrf({nonce,access,refresh}) {
    return createHmac('sha256',secret).update(JSON.stringify([nonce,access,refresh])).digest('base64url');
  }
  function middleware(req,res,next) {
    const read=key=>req.cookies[name(key)];
    req.tokens={nonce:read('nonce'),access:read('access'),refresh:read('refresh')};
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      const actual=Buffer.from(req.get('X-CSRF-Token')||'');
      const expected=Buffer.from(csrf(req.tokens));
      if (!req.tokens.nonce || (req.get('Origin') && req.get('Origin')!==origin)
        || req.get('Sec-Fetch-Site')==='cross-site'
        || actual.length!==expected.length || !timingSafeEqual(actual,expected))
        throw new Problem(403,'INVALID_CSRF');
    }
    next();
  }
  function issue(req,res,pair) {
    const nonce=req.tokens.nonce || randomBytes(32).toString('base64url');
    res.cookie(name('nonce'),nonce,options);
    if (pair) {
      res.cookie(name('access'),pair.access,{...options,maxAge:900000});
      res.cookie(name('refresh'),pair.refresh,{...options,maxAge:604800000});
    }
    return {csrfToken:csrf({...(pair || req.tokens),nonce})};
  }
  function clear(res) {
    for (const key of ['access','refresh','nonce']) res.clearCookie(name(key),options);
  }
  return {middleware,issue,clear};
}

export const requireRole=role=>(req,res,next)=>{
  if (!req.user.roles.includes(role)) throw new Problem(403,'FORBIDDEN');
  next();
};

export const signedIn = auth => async (req, res, next) => {
  req.user = await child('auth.session',()=>auth.user(req.tokens.access));
  next();
};
