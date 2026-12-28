const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

exports.review=async function review({origin,login,code}) {
  const browser=await chromium.launch(process.env.HOST_CHROME?{executablePath:process.env.HOST_CHROME}:{channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:950},colorScheme:'light'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(8000);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const field=label=>page.getByLabel(label,{exact:true});
    const screenshot=async suffix=>{
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Page overflow');
      await page.screenshot({path:'test-results/monitoring'+suffix+'.png',fullPage:true,animations:'disabled'});
    };
    await page.goto(origin+'/local/discover/?admin=1');
    await field('Email').fill(login.email);
    await field('Password').fill(login.password);
    await click('Sign in');
    await click('Send code');
    await field('One-time code').waitFor();
    await field('One-time code').fill(code());
    await click('Verify code');
    await click('Monitoring');
    await page.getByText('Route latency',{exact:true}).waitFor();
    await screenshot('');
    await click('Pause updates');
    await field('Filter routes').fill('not-a-route');
    await page.getByText('No matching traffic in this window.').waitFor();
    await field('Filter routes').fill('/events');
    await page.getByText('GET /events/:eventId',{exact:true}).waitFor();
    await click('Switch theme');
    await page.setViewportSize({width:390,height:844});
    const route=page.getByText('GET /events/:eventId',{exact:true});
    assert.ok((await route.boundingBox()).height<55,'Route names should fit in two lines');
    await screenshot('-mobile');
    await click('Resume');
    await click('Refresh');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
};
