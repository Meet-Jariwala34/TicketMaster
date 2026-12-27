import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { prepareLocalEnv } from '../../infra/local/environment.js';

function fixture(t, content) {
  const dir = mkdtempSync(join(tmpdir(), 'ticketing-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, '.env');
  if (content !== undefined) writeFileSync(path, content);
  return { path, read: () => readFileSync(path, 'utf8'), run: (shell = {}) => prepareLocalEnv(path, shell) };
}

function checkLocal(source) {
  const values = parseEnv(source);
  assert.ok(values.LOCAL_DB_PASSWORD);
  assert.ok(values.SESSION_SECRET.length >= 32);
  const owner = new URL(values.MIGRATION_DATABASE_URL);
  const web = new URL(values.DATABASE_URL);
  assert.equal(owner.username, 'ticketing_owner');
  assert.equal(decodeURIComponent(owner.password), values.LOCAL_DB_PASSWORD);
  assert.equal(web.username, 'ticketing_web');
  assert.equal(web.hostname, '127.0.0.1');
  assert.equal(web.pathname, '/ticketing_dev');
  assert.ok(web.password.length >= 24);
  assert.notEqual(web.password, owner.password);
  assert.equal(values.DB_RUNTIME_ROLE, 'ticketing_api');
  assert.equal(new URL(values.TEST_DATABASE_URL).pathname, '/postgres');
  assert.equal(values.LOCAL_RESET_MAILBOX, '1');
}

test('Windows blank template is filled in place and unrelated entries survive', t => {
  const file = fixture(t, '\uFEFF# Local file\r\nDATABASE_URL=\r\nREDIS_URL=\r\nSESSION_SECRET=  # session\r\nCLOUDINARY_URL="preserve#this"');
  file.run();
  const source = file.read();
  checkLocal(source);
  assert.equal(source.match(/^DATABASE_URL=/gm).length, 1);
  assert.match(source, /^SESSION_SECRET=\w+ # session\r\n/m);
  assert.match(source, /\r\nREDIS_URL=\r\n/);
  assert.ok(source.includes('CLOUDINARY_URL="preserve#this"'));
  assert.ok(!source.replaceAll('\r\n', '').includes('\n'));
});

test('fresh setup and a copy of .env.example both work and reruns keep every credential', t => {
  const template = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
  for (const source of [undefined, '', template]) {
    const file = fixture(t, source);
    file.run();
    const first = file.read();
    checkLocal(first);
    file.run();
    assert.equal(file.read(), first);
  }
});

test('Phase 2 credentials, session secret and custom port are reused', t => {
  const prefix = 'LOCAL_DB_PASSWORD="existing#password"\nSESSION_SECRET=' + 'x'.repeat(40) + '\nPORT=3040\n';
  const file = fixture(t, prefix + "DATABASE_URL=''\n");
  file.run();
  assert.ok(file.read().startsWith(prefix));
  checkLocal(file.read());
  assert.equal(parseEnv(file.read()).APP_ORIGIN, 'http://127.0.0.1:3040');
});

test('an existing Compose password can come from the shell', t => {
  const file = fixture(t, 'LOCAL_DB_PASSWORD=\n');
  file.run({ LOCAL_DB_PASSWORD: 'prior_password' });
  checkLocal(file.read());
  assert.equal(parseEnv(file.read()).LOCAL_DB_PASSWORD, 'prior_password');
});

test('unsafe settings fail before any edit and the message omits secrets', t => {
  for (const source of [
    'DATABASE_URL=postgresql://web:private@db.example.com/prod',
    'SESSION_SECRET=private',
    'MIGRATION_DATABASE_URL=postgresql://owner:private@localhost/dev',
    'LOCAL_RESET_MAILBOX=0',
    'NODE_ENV=production',
    'DATABASE_URL=private\nDATABASE_URL='
  ]) {
    const file = fixture(t, source);
    assert.throws(() => file.run(), err => !err.message.includes('private'));
    assert.equal(file.read(), source);
  }
});

test('discovery preserves existing credentials and rejects non-local services before writing', t => {
  const file = fixture(t, 'REDIS_URL=\r\nELASTICSEARCH_URL=\r\nPORT=8001\r\n');
  const setup = shell => prepareLocalEnv(file.path,shell,true);
  assert.throws(()=>setup({ELASTICSEARCH_URL:'https://example.test'}),/ELASTICSEARCH_URL/);
  assert.throws(()=>setup({SEARCH_DATABASE_URL:'postgresql://private@localhost/dev'}),/SEARCH_DATABASE_URL/);
  assert.throws(()=>setup({ELASTICSEARCH_API_KEY:'private'}),/ELASTICSEARCH_URL/);
  const {env} = setup({});
  assert.equal(env.APP_ORIGIN,'http://127.0.0.1:8001');
  assert.equal(env.REDIS_URL,'redis://127.0.0.1:6379');
  assert.equal(new URL(env.SEARCH_DATABASE_URL).username,'ticketing_search');
  assert.equal(env.SEARCH_DATABASE_URL,setup({}).env.SEARCH_DATABASE_URL);
});

test('a different Redis host port works on Windows and keeps API settings', t => {
  const file = fixture(t, 'LOCAL_REDIS_PORT=6380\r\nREDIS_URL=\r\nPORT=8001\r\n');
  const {env} = prepareLocalEnv(file.path,{},true);
  assert.equal(env.REDIS_URL,'redis://127.0.0.1:6380');
  assert.equal(env.APP_ORIGIN,'http://127.0.0.1:8001');
  assert.equal(prepareLocalEnv(file.path,{},true).env.REDIS_URL,env.REDIS_URL);
});

test('invalid Redis ports and conflicting URLs fail without changing the file', t => {
  for (const setting of ['0','65536','12:6379','6380\nREDIS_URL=redis://127.0.0.1:6379']) {
    const original='LOCAL_REDIS_PORT='+setting+'\n';
    const file=fixture(t,original);
    assert.throws(()=>prepareLocalEnv(file.path,{},true),/REDIS/);
    assert.equal(file.read(),original);
  }
});

test('Phase 7 setup keeps existing credentials and generates distinct local signing secrets once',t=>{
  const file=fixture(t,'PORT=8001\r\nLOCAL_REDIS_PORT=6380\r\nPAYMENT_MODE=\r\n');
  const setup=()=>prepareLocalEnv(file.path,{},false,true);
  const {env}=setup();
  const before=file.read();
  assert.equal(env.PAYMENT_MODE,'local');
  assert.equal(env.LOCAL_REDIS_PORT,'6380');
  assert.equal(env.APP_ORIGIN,'http://127.0.0.1:8001');
  assert.equal(new URL(env.PAYMENT_DATABASE_URL).username,'ticketing_payments');
  assert.equal(new Set([env.SESSION_SECRET,env.TICKET_SIGNING_SECRET,env.LOCAL_PAYMENT_WEBHOOK_SECRET]).size,3);
  setup();
  assert.equal(file.read(),before);
  const unsafe=fixture(t,'PAYMENT_DATABASE_URL=postgresql://user@remote/other');
  assert.throws(()=>prepareLocalEnv(unsafe.path,{},false,true),/PAYMENT_DATABASE_URL/);
  assert.equal(unsafe.read(),'PAYMENT_DATABASE_URL=postgresql://user@remote/other');
});
