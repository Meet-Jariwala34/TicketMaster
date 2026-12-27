import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.js';

export async function checkAuth(t,owner,role,url) {
  const pool=new pg.Pool({connectionString:url,options:'-c role='+role});
  assert.equal((await pool.query('select current_user')).rows[0].current_user,role);
  const logs=[],mail=[];
  const origin='https://tickets.example.test';
  const app=await createApp({pool,origin,secret:randomBytes(32).toString('hex'),
    deliver:(to,token)=>mail.push({to,token}),log:entry=>logs.push(entry)});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.close();await pool.end()});
  await t.test('second API process reports an occupied port and exits unsuccessfully',async()=>{
    const port=String(server.address().port);
    const env={...process.env, PORT:port, APP_ORIGIN:'http://127.0.0.1:'+port,
      NODE_ENV:'test', DATABASE_URL:url, PGOPTIONS:'-c role='+role,
      LOCAL_RESET_MAILBOX:'1', SMTP_URL:'', SESSION_SECRET:randomBytes(32).toString('hex')};
    await assert.rejects(promisify(execFile)(process.execPath,['apps/api/src/server.js'],{env,timeout:10000}),err=>{
      assert.equal(err.code,1);
      assert.match(err.stderr,/EADDRINUSE/);
      assert.doesNotMatch(err.stdout,/listening/);
      return true;
    });
  });
  const jar=new Map();
  let csrf;
  const cookies=()=>Array.from(jar,([k,v])=>k+'='+v).join('; ');
  async function send(method,path,status,body,headers={}) {
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
      method,headers:{cookie:cookies(),'content-type':'application/json','x-csrf-token':csrf||'',origin,...headers},
      body:JSON.stringify(body)});
    const value=response.status===204?{}:await response.json();
    assert.equal(response.status,status,path+' '+(value.error||''));
    assert.ok(response.headers.has('content-security-policy'));
    for(const header of response.headers.getSetCookie()){
      assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Lax/);
      const [k,v]=header.split(';')[0].split('=');
      if(v)jar.set(k,v);else jar.delete(k);
    }
    if(value.csrfToken)csrf=value.csrfToken;
    return value;
  }
  const credentials={email:'sample@example.test',password:'Only for a test 123!'};
  let user;
  await t.test('guest boundaries, CSRF, origin and strict registration',async()=>{
    await send('GET','/me',401);
    await send('POST','/users',403,{});
    await send('GET','/csrf',200);
    await send('POST','/users',403,{}, {origin:'https://wrong.test'});
    await send('POST','/users',400,{name:'Jules',...credentials,role:'admin'});
    user=await send('POST','/users',201,{name:'Jules',...credentials});
    await send('POST','/users',409,{name:'Jules',...credentials});
    const {rows:[row]}=await owner.query('SELECT password_hash FROM credentials WHERE user_id=$1',[user.id]);
    assert.match(row.password_hash,/^\$argon2id\$/);
  });
  await t.test('login, owner isolation, role changes and denied admin access',async()=>{
    await send('POST','/sessions',401,{...credentials,password:'wrong'});
    await send('POST','/sessions',200,credentials);
    const me=await send('GET','/me',200);
    assert.deepEqual(me.roles,['buyer']);
    await send('GET','/users/'+user.id,200);
    await send('GET','/users/00000000-0000-4000-8000-000000000002',403);
    await send('GET','/admin/access',403);
    await owner.query("INSERT INTO user_roles VALUES ($1,'admin')",[user.id]);
    await send('GET','/admin/access',200);
    await owner.query("DELETE FROM user_roles WHERE user_id=$1 AND role='admin'",[user.id]);
    await send('GET','/admin/access',403);
  });
  await t.test('expired access, rotation and refresh reuse revoke the family',async()=>{
    const previous={cookie:cookies(),'x-csrf-token':csrf};
    await owner.query("UPDATE sessions SET access_until=now() WHERE user_id=$1",[user.id]);
    await send('GET','/me',401);
    await send('POST','/sessions/refresh',200);
    assert.notEqual(cookies(),previous.cookie);
    await send('GET','/me',200);
    await send('POST','/sessions/refresh',401,undefined,previous);
    await send('GET','/me',401);
  });
  await t.test('neutral reset response, single use and revocation of existing sessions',async()=>{
    await send('POST','/sessions',200,credentials);
    const prior=cookies();
    const guest=await send('POST','/password-resets',202,{email:'unknown@example.test'});
    const known=await send('POST','/password-resets',202,{email:credentials.email});
    assert.deepEqual(guest,known);assert.equal(mail.length,1);
    const reset={token:mail[0].token,password:'A changed password!'};
    await send('POST','/password-resets/confirm',204,reset);
    await send('GET','/me',401,undefined,{cookie:prior});
    await send('GET','/csrf',200);
    await send('POST','/password-resets/confirm',400,reset);
    await send('POST','/sessions',401,credentials);
    await send('POST','/sessions',200,{...credentials,password:reset.password});
    const signedIn=cookies();
    await send('DELETE','/sessions/current',204);
    await send('GET','/me',401,undefined,{cookie:signedIn});
    for(const secret of [reset.token,reset.password,credentials.email,credentials.password])
      assert.ok(!JSON.stringify(logs).includes(secret));
  });
  await t.test('rate limit rejects excessive submissions',async()=>{
    await send('GET','/csrf',200);
    for(let i=0;i<6;i++)await send('POST','/users',400,{});
    await send('POST','/users',429,{});
  });
}
