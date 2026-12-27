# Phase 3 · Review the Express API

[Thunder Client requests](../tests/thunder/collection.json) · [Local environment](../tests/thunder/local.json) · [Verification SQL](../db/postgres/inspect-auth.sql)

## Start in VS Code

Install Node.js 24, Docker with Compose v2 and the Thunder Client extension. Start Docker. From the repository root run the following in a terminal.

```sh
npm ci
npm run setup:local
npm start
```

Open [readiness](http://127.0.0.1:3000/health/ready). A healthy API returns `{"status":"ready"}`. Run `npm test` in a second terminal. Tests use a disposable database on the configured local PostgreSQL cluster. They do not change the accounts used by Thunder Client.

The setup script creates a private .env only when one does not exist, starts PostgreSQL 17 on loopback port 5432, checks migration history, grants runtime privileges, seeds sample data and creates the restricted ticketing_web login if absent. The API listens on 127.0.0.1 port 3000. Use `npm run dev` for watch mode.

### If you already ran Phase 2

Keep your existing volume and LOCAL_DB_PASSWORD. If you used only shell variables, keep the original password exported before running setup. A new random password cannot unlock an existing database. If .env already exists, edit it in place. Generate two independent random values by running `node -p "require('node:crypto').randomBytes(32).toString('hex')"` twice. Replace the placeholders below. The setup helper expects the local Compose names and URL format. Percent-encode special characters inside URLs.

```dotenv
LOCAL_DB_PASSWORD=<existing-local-password>
MIGRATION_DATABASE_URL=postgresql://ticketing_owner:<existing-local-password>@127.0.0.1:5432/ticketing_dev
TEST_DATABASE_URL=postgresql://ticketing_owner:<existing-local-password>@127.0.0.1:5432/postgres
DB_RUNTIME_ROLE=ticketing_api
DATABASE_URL=postgresql://ticketing_web:<first-random-value>@127.0.0.1:5432/ticketing_dev
SESSION_SECRET=<second-random-value>
PORT=3000
APP_ORIGIN=http://127.0.0.1:3000
LOCAL_RESET_MAILBOX=1
```

For a self-managed PostgreSQL instance, skip setup:local. Use the [database instructions](database.md) to apply migrations and rerun db:grant. Create a restricted login inheriting ticketing_api, assign its password securely and use it for DATABASE_URL. Never run the API as the migration owner. The original seven migrations retain their checksums. Migration 008 adds an access deadline and authentication functions.

## Walk through the API

1. In Thunder Client, import `tests/thunder/collection.json` under Collections. Import `tests/thunder/local.json` under Env and select **TicketMaster local**. The requests include expected status checks. Use a fresh email on every run. All credentials in the example are for local tests only.
2. Enable cookie handling and keep the same base URL. Clear previous localhost cookies before starting. Run requests individually in order. With extension editions that restrict imports, use the routes below and the JSON bodies in the collection.
3. Copy the response's **csrfToken** into the active environment after requests **03, 08, 12, 15 and 18**. Save each change. Cookie rotation changes the required token. For a missing or outdated value, send GET /api/v1/csrf and copy the new value. The collection sends the X-CSRF-Token header on mutations except the intentional failure.
4. After **16**, open the newest JSON file in the ignored `.local-mail/` folder. Check the recipient and copy only the token into **resetToken**. Use it twice to verify replay rejection. Delete local messages when done. Never commit real tokens or export a populated environment.
5. After **20**, inspect the account and sessions using [inspect-auth.sql](../db/postgres/inspect-auth.sql) against ticketing_dev as the development owner. Replace the sample email if changed. Expect buyer membership, an Argon2id hash, a rotated and revoked first session, a consumed reset record and a fresh session.

| Step | Request | Expected result |
| --- | --- | --- |
| 01–03 | GET /health/ready, GET /api/v1/me, GET /api/v1/csrf | 200 ready, 401 LOGIN_REQUIRED, 200 with a nonce cookie and csrfToken |
| 04–06 | POST /api/v1/users | 403 missing CSRF, 400 unexpected role, 201 with buyer ID |
| 07–08 | POST /api/v1/sessions | 401 INVALID_CREDENTIALS, then 200 with session cookies and new csrfToken |
| 09–11 | GET /api/v1/me, /api/v1/users/{otherId}, /api/v1/admin/access | 200 with own profile and roles, then 403 twice |
| 12–14 | POST /api/v1/sessions/refresh, DELETE /api/v1/sessions/current, GET /api/v1/me | 200 rotated, 204 logged out, 401 LOGIN_REQUIRED |
| 15–17 | GET /api/v1/csrf, POST /api/v1/password-resets, POST /api/v1/password-resets/confirm | 200, 202 accepted, 204 password changed |
| 18–20 | GET /api/v1/csrf, repeat confirmation, sign in with new password | 200, 400 INVALID_RESET, 200 signed in |

Example registration body for a JSON request with the current CSRF header and cookie.

```json
{"name":"Sample Buyer","email":"buyer3@example.test","password":"Only-local-demo-123!"}
```

The login body uses only email and password. Reset requests take email. Confirmation takes token and password. Minimum password length is 12 and maximum is 128. A duplicate email returns 409. After 20 rate-limited auth requests from the same IP in a minute, wait for the window to reset.

## Security and scope

- The database stores digests of random opaque tokens. Access lasts 15 minutes. Refresh rotates both cookies within a fixed seven-day session. Reusing a consumed refresh token revokes that session family. Serialize refresh calls across tabs. The server rechecks account status and roles on protected requests.
- Cookies are HttpOnly and SameSite=Lax. HTTPS origins use Secure and the __Host- prefix. HTTP is for loopback development. Production requires an HTTPS origin, TLS termination, server-only secrets and SMTP_URL with MAIL_FROM. The current server binds to loopback for a same-host proxy. Configure trusted proxy addresses explicitly before multi-client deployment and move rate limits to shared infrastructure. The current limiter is per process.
- Reset tokens expire after 15 minutes. Confirming a reset revokes existing login sessions. A new request invalidates the previous token. The local file mailbox is opt-in for development. SMTP delivery currently runs after the 202 response and needs durable retries before deployment. A clickable reset page, verification email and administrator MFA remain future work.
- The admin access endpoint checks permissions only. Registration always assigns buyer. No endpoint grants administrative roles. The role tests use database fixtures. All test payments and previous booking checks remain isolated.
- Stop the server with Ctrl+C. Stop PostgreSQL with `docker compose --env-file .env -f infra/local/postgres.compose.yml stop`. Retain .env for the next run.
