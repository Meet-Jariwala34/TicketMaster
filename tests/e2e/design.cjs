const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {mkdir}=require('node:fs/promises');

exports.review=async function review(origin) {
  await mkdir('test-results',{recursive:true});
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1024},colorScheme:'light'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    const url=origin+'/local/discover/';
    const snap=async name=>{
      await page.screenshot({path:'test-results/design-'+name+'.png'});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name);
    };
    const block=async(pattern)=>{
      let release;
      const wait=new Promise(resolve=>{release=resolve;});
      await page.route(pattern,async route=>{await wait;await route.continue();},{times:1});
      return release;
    };
    const cards=page.locator('a.card');
    await page.goto(url);
    await cards.first().waitFor();
    await page.getByRole('button',{name:'Dark mode'}).click();
    await page.locator('html.dark').waitFor();
    await page.waitForLoadState('networkidle');
    await snap('dark');
    await page.emulateMedia({reducedMotion:'reduce'});
    // Capture the HTML fallback with a failed download. A screenshot waits for
    // font readiness, which can depend on deferred scripts finishing in Chrome.
    const entry='**/assets/index-*.js';
    await page.route(entry,route=>route.abort(),{times:1});
    await page.reload();
    await page.locator('html.dark #launch').waitFor();
    await snap('refresh');

    // With requests paused, inspect the live DOM without waiting on fonts.
    const load=await block(entry);
    const styles=await block('**/assets/main-*.css');
    const search=await block('**/api/v1/events?*');
    await page.reload({waitUntil:'commit'});
    await page.locator('html.dark #launch').waitFor();
    assert.equal(await page.locator('#launch div').evaluate(el=>getComputedStyle(el,':before').animationName),'none');
    const requested=page.waitForRequest('**/assets/main-*.css');
    load();
    await requested;
    assert.equal(await page.locator('#launch').isVisible(),true);
    styles();
    await page.locator('.ph-banner').waitFor();
    await snap('skeleton');
    search();
    await cards.first().waitFor();
    assert.equal(await page.locator('#launch').isVisible(),false);
    await page.getByRole('button',{name:'Light mode'}).click();
    await page.locator('html:not(.dark)').waitFor();
    await page.waitForLoadState('networkidle');
    await snap('discover');
    const verifyDesign=async expected=>{
      const {sizes,overlap}=await page.evaluate(()=>{
        const labels=[...document.querySelectorAll('.discover *')].filter(el=>
          el.offsetWidth && [...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()));
        const sizes=[...new Set(labels.map(el=>parseFloat(getComputedStyle(el).fontSize)))].sort((a,b)=>a-b);
        const panel=document.querySelector('.feature-copy').getBoundingClientRect();
        const controls=document.querySelector('.slide-nav').getBoundingClientRect();
        return {sizes,overlap:panel.right>controls.left && panel.top<controls.bottom && panel.bottom>controls.top};
      });
      assert.deepEqual(sizes,expected);
      assert.equal(overlap,false);
    };
    await verifyDesign([13,16,22,48]);
    const headline=page.locator('.spotlight h2');
    const first=await headline.innerText();
    await page.getByLabel('Next featured event').click();
    assert.notEqual(await headline.innerText(),first);
    await page.getByLabel('Previous featured event').click();
    await page.getByRole('button',{name:'Sports',exact:true}).click();
    await page.getByText('Night Rally',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Clear filters'}).click();
    await headline.waitFor();
    for(const width of [1024,820,768,721,720,390,360,320]){
      await page.setViewportSize({width,height:800});
      await verifyDesign(width<=760?[13,16,20,32]:[13,16,22,48]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'header at '+width);
    }
    await page.setViewportSize({width:390,height:844});
    await page.waitForLoadState('networkidle');
    await snap('mobile');
    await cards.first().click();
    await page.locator('.chair').first().waitFor();
    await page.locator('.chair:enabled').first().click();
    assert.equal(await page.locator('.chair[aria-pressed=true]').count(),1);
    await snap('booking');
    await page.setViewportSize({width:1280,height:900});
    for(const [query,path,ready] of [
      ['host=1','**/api/v1/me','.hs-login'],
      ['admin=1','**/api/v1/me','.gate form'],
      ['account=1','**/api/v1/me','dialog'],
      ['event=00000000-0000-4000-8000-000000000060','**/api/v1/events/*/performances?*','.chair']
    ]) {
      const done=await block(path);
      await page.goto(url+'?'+query,{waitUntil:'domcontentloaded'});
      await page.locator('.placeholder').first().waitFor();
      done();
      await page.locator(ready).first().waitFor();
      await snap(query.split('=')[0]);
    }
    await page.route('**/api/v1/events?*',route=>route.fulfill({status:503,json:{}}),{times:1});
    await page.goto(url);
    await page.getByRole('button',{name:'Refresh results'}).click();
    await cards.first().waitFor();
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
};
