import assert from 'node:assert/strict';

export function client(server, origin, cookiesAtStart = []) {
  const jar=new Map(cookiesAtStart);
  let csrf;
  const cookies=()=>Array.from(jar,([k,v])=>k+'='+v).join('; ');
  async function send(method,path,status,body,headers={}) {
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
      method,headers:{cookie:cookies(),'content-type':'application/json','x-csrf-token':csrf||'',origin,...headers},
      body:JSON.stringify(body)});
    const value=response.status===204?{}:await response.json();
    assert.ok([status].flat().includes(response.status), method+' '+path+' '+response.status+' '+(value.error||''));
    assert.ok(response.headers.has('content-security-policy'));
    for(const header of response.headers.getSetCookie()){
      assert.match(header,/HttpOnly/);if (origin.startsWith('https:')) assert.match(header,/Secure/);
      else assert.doesNotMatch(header,/Secure/);
      assert.match(header,/SameSite=Lax/);
      const [k,v]=header.split(';')[0].split('=');
      if(v)jar.set(k,v);else jar.delete(k);
    }
    if(value.csrfToken)csrf=value.csrfToken;
    return value;
  }
  return {send, cookies, get csrf() { return csrf; }};
}
