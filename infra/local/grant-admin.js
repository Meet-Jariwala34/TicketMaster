import pg from 'pg';

const { NODE_ENV, MIGRATION_DATABASE_URL, LOCAL_DB_PASSWORD } = process.env;
const email = process.argv[2]?.toLowerCase();
const local = 'postgresql://ticketing_owner:' + encodeURIComponent(LOCAL_DB_PASSWORD) + '@127.0.0.1:5432/ticketing_dev';
if (NODE_ENV === 'production' || !LOCAL_DB_PASSWORD || MIGRATION_DATABASE_URL !== local)
  throw Error('Only the local Compose database is supported.');
if (!/^[a-z0-9._+-]+@example\.test$/.test(email ?? ''))
  throw Error('Usage: npm run admin:grant -- staff8@example.test');

const db = new pg.Client({connectionString: local, connectionTimeoutMillis: 3000, statement_timeout: 5000});
try {
  await db.connect();
  await db.query('BEGIN');
  await db.query('SET LOCAL search_path=pg_catalog,ticketing,pg_temp');
  const {rows:[user]} = await db.query(`
    SELECT u.id FROM users u JOIN credentials c ON c.user_id=u.id
    WHERE lower(u.email)=$1 AND u.status='active' FOR UPDATE OF u`,[email]);
  if (!user) throw Error('Register this local test account first.');
  const result = await db.query("INSERT INTO user_roles VALUES($1,'admin') ON CONFLICT DO NOTHING",[user.id]);
  if (result.rowCount) {
    await db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[user.id]);
    await db.query('UPDATE password_resets SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL',[user.id]);
    await db.query(`INSERT INTO audit_log(action,target_type,target_id,reason,outcome)
      VALUES('users.grant','users',$1,'Local development fixture','admin')`,[user.id]);
  }
  await db.query('COMMIT');
  console.log('Local administrator ready. Sign in and request a new staff code.');
} finally {
  await db.end();
}
