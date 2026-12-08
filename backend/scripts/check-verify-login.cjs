#!/usr/bin/env node
/*
 * Diagnoses a 401 from verify-phase01.cjs. Read-only.
 *   1. Looks in the LOCAL testsphere_verify database: does the admin exist, is it ACTIVE,
 *      and does VERIFY_PASSWORD match its stored hash?
 *   2. Calls the running API's login with the same details and reports the HTTP status.
 * If (1) says the password matches but (2) is 401, the API is running on a DIFFERENT
 * database (restart it with DATABASE_URL pointing at testsphere_verify).
 * Never prints a password or a hash.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const { Client } = require(path.join(__dirname, '..', 'node_modules', 'pg'));

const email = process.env.VERIFY_ADMIN_EMAIL || 'admin@testsphere.local';
const password = process.env.VERIFY_PASSWORD;
const api = (process.env.API_URL || 'http://localhost:3000').replace(/\/$/, '');
if (!password) { console.error('Set VERIFY_PASSWORD first.'); process.exit(2); }

const u = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname)) { console.error('DATABASE_URL is not local; refusing.'); process.exit(2); }
u.pathname = '/testsphere_verify';

(async () => {
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  const users = await c.query('SELECT count(*)::int AS n FROM users');
  const r = await c.query('SELECT status, password_hash FROM users WHERE lower(email) = lower($1)', [email]);
  await c.end();
  console.log(`testsphere_verify database: ${users.rows[0].n} users`);
  if (r.rowCount === 0) console.log(`CHECK 1: no user ${email} in testsphere_verify -> run setup-verify-db.cjs with RESET_VERIFY_DB=true`);
  else {
    const ok = await bcrypt.compare(password, r.rows[0].password_hash);
    console.log(`CHECK 1: user exists, status=${r.rows[0].status}, VERIFY_PASSWORD ${ok ? 'MATCHES' : 'DOES NOT MATCH'} the stored password`);
  }
  try {
    const res = await fetch(api + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    console.log(`CHECK 2: API login HTTP ${res.status}`);
    if (res.status === 401) console.log('=> If CHECK 1 matched, the running API is on a different database. Restart it with DATABASE_URL set to testsphere_verify.');
    if (res.status === 429) console.log('=> Rate limited. Wait a minute and retry.');
  } catch (e) {
    console.log('CHECK 2: API not reachable at ' + api);
  }
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
