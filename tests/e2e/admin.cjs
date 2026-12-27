// Synthetic browser fixtures belong only in the disposable Actions database.
const { chromium }=require('playwright-core');
const { once }=require('node:events');
const { execFileSync, spawn }=require('node:child_process');
const assert=require('node:assert/strict');
const { readdir,readFile }=require('node:fs/promises');
const { randomUUID }=require('node:crypto');
const pg=require('pg');

async function review() {
  const origin='http://127.0.0.1:3000';
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.APP_ORIGIN,origin);
  assert.equal(process.env.MIGRATION_DATABASE_URL,
    'postgresql://ticketing_owner:ci_disposable_database@127.0.0.1:5432/ticketing_dev');
  const db=new pg.Client({connectionString:process.env.MIGRATION_DATABASE_URL});
  const server=spawn(process.execPath,['apps/api/src/server.js'],{stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    server.stdout.resume();
    await db.connect();
    const org='00000000-0000-4000-8000-000000000010';
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1366,height:950},colorScheme:'light'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const fill=(label,value)=>page.getByLabel(label,{exact:true}).fill(value);
    const visible=text=>page.getByText(text,{exact:true}).first().waitFor({state:'visible'});
    const screenshot=async name=>{
      await page.evaluate(()=>document.fonts.ready);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,name+' overflow');
      assert.ok(await page.locator('.staff-tag').evaluateAll(tags=>tags.every(t=>
        t.getBoundingClientRect().top>=document.querySelector('header').getBoundingClientRect().bottom)),
        'Staff labels should stay below the header');
      await page.screenshot({path:'test-results/admin-'+name+'.png',fullPage:true,animations:'disabled'});
    };
    await page.goto(origin+'/local/discover/?admin=1');
    const email='review8@example.test';
    await click('Register a buyer account');
    await fill('Display name','Alex Rivera');
    await fill('Email',email);
    const password=randomUUID();
    await fill('Password',password);
    await click('Create account');
    await page.getByRole('status').filter({hasText:'Buyer account created'}).waitFor();
    execFileSync(process.execPath,['infra/local/grant-admin.js',email]);
    await click('Back to sign in');
    await fill('Email',email);
    await fill('Password',password);
    await click('Sign in');
    await click('Send code');
    await page.getByRole('status').filter({hasText:'A code was sent'}).waitFor();
    const file=(await readdir('.local-mail')).find(n=>n.startsWith('admin-'));
    const mail=JSON.parse(await readFile('.local-mail/'+file,'utf8'));
    assert.equal(mail.to,email);
    await fill('One-time code',mail.token);
    await click('Verify code');
    await visible('No ledger entries');
    await db.query(`
      INSERT INTO ticketing.ledger_entries(host_id,effect_key,kind,amount_minor,currency,created_at)
      SELECT $1,kind||n,kind,amount,'INR',now()-n*interval '1 day'
      FROM unnest(ARRAY[3825000,2500000,4675000,3050000,1850000,3200000,2100000]) WITH ORDINALITY t(s,n)
      CROSS JOIN LATERAL (VALUES ('sale',s),('fee',s/10),('cost',-s/20),('refund',-s/50)) v(kind,amount)`,[org]);
    await click('Apply');
    await visible('Daily ledger');
    await screenshot('desktop');
    await page.setViewportSize({width:390,height:844});
    await page.locator('.day-list summary').first().click();
    assert.ok(await page.locator('.day-list details[open]').count());
    await screenshot('mobile');
    await click('Switch theme');
    await click('Record entry');
    await page.getByRole('dialog').getByLabel('Host ID').fill(org);
    await fill('Amount in minor units','7500');
    await fill('Reason','Printing expense');
    await click('Confirm add ledger entry');
    await page.getByRole('status').filter({hasText:'recorded'}).waitFor();
    await click('Tasks');
    await click('Add task');
    await fill('Name','Reconcile weekend settlements');
    await fill('Reason','Weekly finance review');
    await click('Confirm add task');
    await visible('Reconcile weekend settlements');
    await screenshot('tasks-dark');
    await click('Complete');
    await fill('Reason','All entries matched');
    await click('Confirm complete');
    await visible('done');
    await click('Audit log');
    await visible('tasks.done');
    await click('Users');
    await page.locator('.record').getByText('Alex Rivera').waitFor();
    await click('Events');
    await visible('Echo Harbor');
    await click('Offers');
    await visible('No records found.');
    await click('Sign out');
    await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Staff registration, sign-in, verification, empty and populated reports, expense, tasks, audit and sign-out passed.');
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
    await db.end();
  }
}
review().catch(e=>{console.error(e);process.exitCode=1;});
