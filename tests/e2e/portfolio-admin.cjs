// Run against an isolated HTTPS portfolio build with Playwright Core.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
  const origin=new URL(process.argv[2]).origin;
  const browser=await chromium.launch(process.env.HOST_CHROME?{executablePath:process.env.HOST_CHROME}:{channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:375,height:820},ignoreHTTPSErrors:origin==='https://localhost:8919'});
    page.setDefaultTimeout(18000);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const report=origin+'/api/v1/demo/admin/report';
    await page.goto(origin);
    await page.getByRole('link',{name:'Admin',exact:true}).click();
    await page.getByText('Admin sign in').waitFor();
    assert.equal((await page.request.get(report)).status(),401);
    assert.equal((await page.request.post(origin+'/api/v1/demo/admin/login')).status(),403);
    await click('Sign in as demo admin');
    await page.getByText('Admin overview').waitFor();
    const data=await (await page.request.get(report)).json();
    assert.ok(data.events.length);
    assert.equal((await page.request.get(origin+'/api/v1/admin/access')).status(),403);
    await click('Hosts');
    await page.getByText('Verified host').waitFor();
    await click('Transactions');
    await page.getByText(/No transactions yet|Latest 25 transactions/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.setViewportSize({width:1280,height:900});
    await page.reload();
    await page.getByText('Admin overview').waitFor();
    await click('Sign out');
    await page.getByText('Admin sign in').waitFor();
    assert.equal((await page.request.get(report)).status(),401);
    console.log('Portfolio admin passed',data.events.length,'events',data.sales.length,'transactions');
  }finally{await browser.close();}
})();
