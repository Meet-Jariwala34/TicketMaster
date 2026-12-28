import argon2 from 'argon2';
import { randomBytes, createHash } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');
const digest = value => value ? createHash('sha256').update(value).digest() : null;
const hash = password => argon2.hash(password, {
  type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1
});
export class Problem extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

export async function identity(pool) {
  const fallback = await hash(token());
  let active = 0;
  async function bounded(work) {
    if (active >= 4) throw new Problem(503,'AUTH_BUSY');
    active++;
    try { return await work(); } finally { active--; }
  }
  const call = async (sql, args) => (await pool.query(sql,args)).rows[0]?.result;
  async function verifyPassword(email,password) {
    const encoded = await call('SELECT ticketing.auth_lookup($1) AS result',[email]);
    const ok = await bounded(()=>argon2.verify(encoded || fallback,password));
    if (!ok || !encoded) throw new Problem(401,'INVALID_CREDENTIALS');
    return encoded;
  }
  return {
    verifyPassword,
    async register({name,email,password}) {
      const encoded = await bounded(()=>hash(password));
      try {
        return await call('SELECT ticketing.auth_register($1,$2,$3) AS result',[name,email,encoded]);
      } catch (err) {
        if (err.code === '23505') throw new Problem(409,'EMAIL_IN_USE');
        throw err;
      }
    },
    async login({email,password}) {
      const encoded=await verifyPassword(email,password);
      const access=token(), refresh=token();
      const id=await call('SELECT ticketing.auth_login($1,$2,$3,$4) AS result',
        [email,encoded,digest(access),digest(refresh)]);
      if (!id) throw new Problem(401,'INVALID_CREDENTIALS');
      return {access,refresh};
    },
    async user(access) {
      const user=access && (await pool.query('SELECT * FROM ticketing.auth_user($1)',[digest(access)])).rows[0];
      if (!user) throw new Problem(401,'LOGIN_REQUIRED');
      return user;
    },
    async rotate(previous) {
      const access=token(),refresh=token();
      const ok=previous && await call('SELECT ticketing.auth_rotate($1,$2,$3) AS result',
        [digest(previous),digest(access),digest(refresh)]);
      if (!ok) throw new Problem(401,'INVALID_REFRESH');
      return {access,refresh};
    },
    logout({access,refresh}) {
      return pool.query('SELECT ticketing.auth_logout($1,$2)',[digest(access),digest(refresh)]);
    },
    async requestReset(email) {
      const key=token();
      const found=await call('SELECT ticketing.auth_request_reset($1,$2) AS result',[email,digest(key)]);
      return found ? key : null;
    },
    async reset({token: key,password}) {
      const encoded=await bounded(()=>hash(password));
      if (!await call('SELECT ticketing.auth_reset($1,$2) AS result',[digest(key),encoded]))
        throw new Problem(400,'INVALID_RESET');
    }
  };
}
