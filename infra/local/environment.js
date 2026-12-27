import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const key = () => randomBytes(32).toString('hex');
const url = (user, password, db) =>
  'postgresql://' + user + ':' + encodeURIComponent(password) + '@127.0.0.1:5432/' + db;

function invalid(field, hint) {
  throw Error(field + ': ' + hint + ' No settings changed. See docs/auth.md.');
}

// Edit only simple empty assignments. Preserve comments, unrelated services and CRLF.
function fillBlanks(source, values) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source ? source.split(/\r?\n/) : [];
  if (lines.at(-1) === '') lines.pop();
  for (const [name, value] of Object.entries(values)) {
    const assignment = new RegExp('^([ \\t]*(?:export[ \\t]+)?' + name + '[ \\t]*=)(.*)$');
    const i = lines.findIndex(line => assignment.test(line));
    if (i < 0) {
      lines.push(name + '=' + value);
    } else {
      const [, prefix, rhs] = lines[i].match(assignment);
      if (!/^\s*(?:""|'')?\s*(?:#.*)?$/.test(rhs)) invalid(name, 'Check for duplicate or malformed entries.');
      const comment = rhs.includes('#') ? ' ' + rhs.slice(rhs.indexOf('#')) : '';
      lines[i] = prefix + value + comment;
    }
  }
  return lines.join(eol) + eol;
}

export function localRedisUrl(port = '6379') {
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port)>65535) {
    invalid('LOCAL_REDIS_PORT','Use a port number from 1 to 65535.');
  }
  return 'redis://127.0.0.1:' + port;
}

export function prepareLocalEnv(path = '.env', shell = process.env, discovery = false, payments = false) {
  const exists = existsSync(path);
  const original = exists ? readFileSync(path, 'utf8') : '';
  const source = original.replace(/^\uFEFF/, '');
  if (source.includes('\0')) invalid('.env', 'Save the file in VS Code using UTF-8.');
  const file = parseEnv(source);
  if (shell.NODE_ENV === 'production' || file.NODE_ENV === 'production') throw Error('Local setup only');

  const env = { ...file, ...shell };
  if (!env.LOCAL_DB_PASSWORD && (env.MIGRATION_DATABASE_URL || env.TEST_DATABASE_URL)) {
    invalid('LOCAL_DB_PASSWORD', 'Set the original local PostgreSQL password before running setup.');
  }
  if (env.PORT && (!/^\d{1,5}$/.test(env.PORT) || Number(env.PORT) < 1 || Number(env.PORT) > 65535)) {
    invalid('PORT', 'Use a port number from 1 to 65535.');
  }
  const owner = env.LOCAL_DB_PASSWORD || key();
  if (!file.LOCAL_DB_PASSWORD && !/^[a-zA-Z0-9_-]+$/.test(owner)) {
    invalid('LOCAL_DB_PASSWORD', 'Put the quoted password in .env before running setup.');
  }
  const defaults = {
    LOCAL_DB_PASSWORD: owner,
    MIGRATION_DATABASE_URL: url('ticketing_owner', owner, 'ticketing_dev'),
    TEST_DATABASE_URL: url('ticketing_owner', owner, 'postgres'),
    DB_RUNTIME_ROLE: 'ticketing_api',
    DATABASE_URL: url('ticketing_web', key(), 'ticketing_dev'),
    SESSION_SECRET: key(),
    PORT: '3000',
    APP_ORIGIN: 'http://127.0.0.1:' + (env.PORT || '3000'),
    LOCAL_RESET_MAILBOX: '1'
  };
  if (discovery) {
    Object.assign(defaults, {
      SEARCH_DATABASE_URL: url('ticketing_search',key(),'ticketing_dev'),
      ELASTICSEARCH_URL:'http://127.0.0.1:9200',
      REDIS_URL:localRedisUrl(env.LOCAL_REDIS_PORT || '6379')
    });
    if (env.ELASTICSEARCH_API_KEY || env.SEARCH_INDEX) invalid('ELASTICSEARCH_URL','Use local services without a cloud key or custom index.');
  }
  if (payments) {
    Object.assign(defaults,{PAYMENT_MODE:'local',LOCAL_PAYMENT_WEBHOOK_SECRET:key(),TICKET_SIGNING_SECRET:key(),
      PAYMENT_DATABASE_URL:url('ticketing_payments',key(),'ticketing_dev'),DB_PAYMENT_ROLE:'ticketing_payments'});
  }
  const missing = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    if (shell[name] === '' || (file[name] && shell[name] && file[name] !== shell[name])) {
      invalid(name, 'Clear the conflicting shell variable or match it to .env.');
    }
    if (!env[name]) env[name] = fallback;
    // Never copy arbitrary shell secrets to disk. The Compose password is the
    // documented exception for a Phase 2 project initialized from the shell.
    if (!file[name] && (!shell[name] || name === 'LOCAL_DB_PASSWORD')) missing[name] = fallback;
  }
  for (const field of ['MIGRATION_DATABASE_URL', 'TEST_DATABASE_URL', 'DB_RUNTIME_ROLE']) {
    if (env[field] !== defaults[field]) invalid(field, 'Expected the local Compose setting.');
  }
  if (discovery) {
    for (const name of ['ELASTICSEARCH_URL','REDIS_URL']) {
      if (env[name]!==defaults[name]) invalid(name, 'Expected '+defaults[name]+' for local Compose.');
    }
    let worker;
    try { worker=decodeURIComponent(new URL(env.SEARCH_DATABASE_URL).password); }
    catch { invalid('SEARCH_DATABASE_URL','Invalid PostgreSQL URL.'); }
    if (worker.length<24 || env.SEARCH_DATABASE_URL!==url('ticketing_search',worker,'ticketing_dev')) {
      invalid('SEARCH_DATABASE_URL','Use a restricted local worker account.');
    }
  }
  if (payments) {
    let worker;
    try { worker=decodeURIComponent(new URL(env.PAYMENT_DATABASE_URL).password); }
    catch { invalid('PAYMENT_DATABASE_URL','Invalid PostgreSQL URL.'); }
    if (worker.length<24 || env.PAYMENT_DATABASE_URL!==url('ticketing_payments',worker,'ticketing_dev')
      || env.DB_PAYMENT_ROLE!=='ticketing_payments') invalid('PAYMENT_DATABASE_URL','Use the local payments login.');
    if (!['local','stripe'].includes(env.PAYMENT_MODE) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(env.APP_ORIGIN))
      invalid('PAYMENT_MODE','Use local or stripe on the development server at 127.0.0.1.');
    const secrets=[env.LOCAL_PAYMENT_WEBHOOK_SECRET,env.TICKET_SIGNING_SECRET,env.SESSION_SECRET];
    if (new Set(secrets).size!==3 || secrets.some(s=>s.length<32))
      invalid('TICKET_SIGNING_SECRET','Use independent random signing keys of at least 32 characters.');
  }
  let password;
  try {
    password = decodeURIComponent(new URL(env.DATABASE_URL).password);
  } catch {
    invalid('DATABASE_URL', 'Invalid PostgreSQL URL.');
  }
  if (password.length < 24 || env.DATABASE_URL !== url('ticketing_web', password, 'ticketing_dev')) {
    invalid('DATABASE_URL', 'Expected a restricted local ticketing_web URL with a strong password.');
  }
  if (Buffer.byteLength(env.SESSION_SECRET) < 32) invalid('SESSION_SECRET', 'Use at least 32 random bytes.');

  if (env.LOCAL_RESET_MAILBOX !== '1' && !(env.SMTP_URL && env.MAIL_FROM)) {
    invalid('LOCAL_RESET_MAILBOX', 'Set it to 1 for the local test inbox or configure SMTP_URL and MAIL_FROM.');
  }

  if (Object.keys(missing).length || source !== original) {
    const updated = fillBlanks(source, missing);
    const parsed = parseEnv(updated);
    for (const [name, value] of Object.entries({ ...file, ...missing })) {
      if (parsed[name] !== value) invalid(name, 'Check for duplicate keys or multiline settings.');
    }
    const target = exists ? path + '.' + randomUUID() : path;
    writeFileSync(target, updated, { flag: 'wx', mode: 0o600 });
    if (exists) renameSync(target, path);
  }
  return { env, password };
}
