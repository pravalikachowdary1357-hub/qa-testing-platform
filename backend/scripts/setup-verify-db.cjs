#!/usr/bin/env node
/*
 * Creates a SEPARATE, throw-away local database for verification:
 *   testsphere_verify  (same Postgres server as DATABASE_URL in backend/.env)
 * and fills it with the schema, the permission catalog, demo users, one
 * organization and one product. Your existing database is not touched.
 *
 * Safety:
 *   - refuses to run unless the database host is localhost / 127.0.0.1 / ::1
 *   - only ever creates / uses the database named testsphere_verify
 *   - never reads or prints a password; VERIFY_PASSWORD (a NEW throw-away
 *     password you choose, not any real one) is used for all test accounts
 *
 * Usage (PowerShell):
 *   cd backend
 *   npx nest build                      (once; seed needs the compiled client)
 *   $env:VERIFY_PASSWORD = "<new throw-away password>"
 *   node scripts/setup-verify-db.cjs
 *   (add  $env:RESET_VERIFY_DB = "true"  to drop and recreate the verify DB)
 */
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { Client } = require(path.join(__dirname, '..', 'node_modules', 'pg'));

const DB_NAME = 'testsphere_verify';
const base = process.env.DATABASE_URL;
const password = process.env.VERIFY_PASSWORD;

function fail(msg) {
  console.error('\nSTOP: ' + msg);
  process.exit(1);
}

if (!base) fail('DATABASE_URL is not set (backend/.env or the shell).');
if (!password || password.length < 8) fail('Set VERIFY_PASSWORD to a NEW throw-away password of at least 8 characters.');

const baseUrl = new URL(base);
if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(baseUrl.hostname)) {
  fail(`DATABASE_URL points at "${baseUrl.hostname}", which is not this computer. This script only runs against a local database.`);
}

const adminUrl = new URL(base);
adminUrl.pathname = '/postgres';
const verifyUrl = new URL(base);
verifyUrl.pathname = '/' + DB_NAME;

(async () => {
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect().catch((e) => fail('Cannot connect to Postgres: ' + e.message));
  if (process.env.RESET_VERIFY_DB === 'true') {
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    console.log(`Dropped ${DB_NAME} (RESET_VERIFY_DB=true)`);
  }
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
  if (exists.rowCount === 0) {
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    console.log(`Created database ${DB_NAME}`);
  } else {
    console.log(`Database ${DB_NAME} already exists, reusing it`);
  }
  await admin.end();

  const env = { ...process.env, DATABASE_URL: verifyUrl.toString(), SEED_ADMIN_PASSWORD: password, SEED_DEFAULT_PASSWORD: password };
  const run = (label, cmd, args) => {
    console.log(`\n== ${label}`);
    const r = spawnSync(cmd, args, { cwd: path.join(__dirname, '..'), env, stdio: 'inherit', shell: true });
    if (r.status !== 0) fail(`${label} failed (exit ${r.status}).`);
  };
  run('Apply migrations to the verify database', 'npx', ['prisma', 'migrate', 'deploy']);
  run('Seed permissions, roles and demo users', 'node', ['prisma/seed.cjs']);

  const { PrismaClient } = require(path.join(__dirname, '..', 'dist', 'generated', 'prisma', 'client.js'));
  const { PrismaPg } = require(path.join(__dirname, '..', 'node_modules', '@prisma', 'adapter-pg'));
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: verifyUrl.toString() }) });
  try {
    const org = await prisma.organization.upsert({
      where: { name: 'Verification Org' },
      update: {},
      create: { name: 'Verification Org', orgKey: 'VRFY', description: 'Throw-away organization for Phase 0/1 verification' },
    });
    const moved = await prisma.user.updateMany({ data: { organizationId: org.id } });
    const existing = await prisma.product.findFirst({ where: { organizationId: org.id } });
    if (!existing) {
      await prisma.product.create({
        data: {
          organizationId: org.id,
          name: 'Verification Product',
          productKey: 'VRFY',
          description: 'Throw-away product for Phase 0/1 verification',
          environment: 'Test',
          release: 'v0',
          testCoverage: 0,
          passRate: 0,
        },
      });
    }
    console.log(`\nOrganization "${org.name}" ready; ${moved.count} seeded users attached; product ready.`);
  } finally {
    await prisma.$disconnect();
  }

  const masked = new URL(verifyUrl.toString());
  if (masked.password) masked.password = '***';
  console.log('\nDONE. Verification database:', masked.toString());
  console.log('Next: restart the API with DATABASE_URL pointing at that database (your .env value with the database name changed to ' + DB_NAME + ').');
  console.log('Admin login for verification: admin@testsphere.local with the VERIFY_PASSWORD you just set.');
})().catch((e) => fail(e && e.message ? e.message : String(e)));
