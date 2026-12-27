import pg from 'pg';

const { NODE_ENV, MIGRATION_DATABASE_URL, LOCAL_DB_PASSWORD } = process.env;
const id = process.argv[2];
const local = 'postgresql://ticketing_owner:' + encodeURIComponent(LOCAL_DB_PASSWORD) + '@127.0.0.1:5432/ticketing_dev';

if (NODE_ENV === 'production' || !LOCAL_DB_PASSWORD || MIGRATION_DATABASE_URL !== local) {
  console.error('Local Docker development database only. Run npm run setup:local first.');
  process.exitCode = 1;
} else if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id ?? '')) {
  console.error('Usage: npm run host:verify -- <hostId>');
  process.exitCode = 1;
} else {
  const db = new pg.Client({connectionString: local, connectionTimeoutMillis: 3000, statement_timeout: 5000});
  try {
    await db.connect();
    const {rows: [check]} = await db.query("SELECT current_database()='ticketing_dev' AS local");
    if (!check.local) throw Error();
    const {rows: [row]} = await db.query(
      "SELECT ticketing.approve_host($1,NULL,'Local development fixture') AS result", [id]);
    console.log(JSON.stringify(row.result));
  } catch (error) {
    console.error(error.code === 'TM409' ? 'Host is missing or no longer pending.' : 'Check local setup and migrations.');
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
