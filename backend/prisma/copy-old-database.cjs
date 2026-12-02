// Copies ALL data from the OLD database into the NEW database.
// - The OLD database is only read. Nothing in it is changed.
// - The NEW database is emptied first (the starter seed accounts are replaced
//   by your real old data), then filled with the old rows.
//
// Usage (PowerShell, from the backend folder):
//   $env:OLD_DATABASE_URL = "postgresql://...old..."
//   $env:NEW_DATABASE_URL = "postgresql://...new neon..."
//   $env:CONFIRM_COPY     = "YES"
//   node prisma/copy-old-database.cjs
const path = require('path');

let pg;
try {
  pg = require(path.join(__dirname, '..', 'node_modules', 'pg'));
} catch {
  pg = require('pg');
}
const { Client } = pg;

const oldUrl = process.env.OLD_DATABASE_URL;
const newUrl = process.env.NEW_DATABASE_URL;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!oldUrl || !newUrl) fail('Set OLD_DATABASE_URL and NEW_DATABASE_URL first.');
if (process.env.CONFIRM_COPY !== 'YES') {
  fail('The NEW database will be emptied first. Set $env:CONFIRM_COPY = "YES" to continue.');
}

const describe = (url) => {
  const u = new URL(url);
  return `${u.hostname}${u.pathname}`;
};
if (describe(oldUrl) === describe(newUrl)) fail('OLD and NEW point to the same database. Stopping.');

const q = (name) => `"${String(name).replace(/"/g, '""')}"`;

async function tableList(client) {
  const res = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`,
  );
  return res.rows.map((r) => r.table_name);
}

async function columnMap(client, tables) {
  const res = await client.query(
    `SELECT table_name, column_name, data_type
     FROM information_schema.columns WHERE table_schema = 'public' ORDER BY ordinal_position`,
  );
  const map = {};
  for (const row of res.rows) {
    if (!tables.includes(row.table_name)) continue;
    (map[row.table_name] ||= []).push({ name: row.column_name, type: row.data_type });
  }
  return map;
}

async function main() {
  console.log(`OLD database: ${describe(oldUrl)} (read only)`);
  console.log(`NEW database: ${describe(newUrl)} (will be emptied, then filled)`);

  const oldDb = new Client({ connectionString: oldUrl, ssl: oldUrl.includes('localhost') ? false : { rejectUnauthorized: false } });
  const newDb = new Client({ connectionString: newUrl, ssl: newUrl.includes('localhost') ? false : { rejectUnauthorized: false } });
  await oldDb.connect();
  await newDb.connect();
  await oldDb.query('SET default_transaction_read_only = on');

  const oldTables = await tableList(oldDb);
  const newTables = await tableList(newDb);
  const common = oldTables.filter((t) => newTables.includes(t));
  const onlyOld = oldTables.filter((t) => !newTables.includes(t));
  if (onlyOld.length) console.log(`Skipping tables that do not exist in the new database: ${onlyOld.join(', ')}`);
  console.log(`Tables to copy: ${common.length}`);

  const oldCols = await columnMap(oldDb, common);
  const newCols = await columnMap(newDb, newTables);

  await newDb.query('BEGIN');
  try {
    let relaxed = true;
    try {
      await newDb.query("SET LOCAL session_replication_role = 'replica'");
    } catch {
      relaxed = false;
    }

    // Foreign-key order, used only when the relaxed mode above is not allowed.
    let order = common.slice();
    if (!relaxed) {
      const fk = await newDb.query(
        `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
         FROM pg_constraint c WHERE c.contype = 'f'`,
      );
      const clean = (s) => s.replace(/^"?public"?\./, '').replace(/"/g, '');
      const deps = new Map(common.map((t) => [t, new Set()]));
      for (const row of fk.rows) {
        const child = clean(row.child);
        const parent = clean(row.parent);
        if (child !== parent && deps.has(child) && deps.has(parent)) deps.get(child).add(parent);
      }
      order = [];
      const done = new Set();
      while (order.length < common.length) {
        const ready = common.filter((t) => !done.has(t) && [...deps.get(t)].every((d) => done.has(d)));
        const next = ready.length ? ready : common.filter((t) => !done.has(t)).slice(0, 1);
        next.forEach((t) => {
          done.add(t);
          order.push(t);
        });
      }
    }

    await newDb.query(`TRUNCATE TABLE ${newTables.map(q).join(', ')} RESTART IDENTITY CASCADE`);

    const summary = [];
    for (const table of order) {
      const newNames = new Set(newCols[table].map((c) => c.name));
      const cols = oldCols[table].filter((c) => newNames.has(c.name));
      if (cols.length === 0) continue;
      const colSql = cols.map((c) => q(c.name)).join(', ');
      const rows = (await oldDb.query(`SELECT ${colSql} FROM ${q(table)}`)).rows;

      const batchSize = Math.max(1, Math.min(500, Math.floor(60000 / cols.length)));
      for (let i = 0; i < rows.length; i += batchSize) {
        const batch = rows.slice(i, i + batchSize);
        const params = [];
        const tuples = batch.map((row) => {
          const marks = cols.map((c) => {
            let value = row[c.name];
            if (value !== null && value !== undefined && (c.type === 'json' || c.type === 'jsonb')) {
              value = JSON.stringify(value);
            }
            params.push(value === undefined ? null : value);
            return `$${params.length}`;
          });
          return `(${marks.join(', ')})`;
        });
        await newDb.query(`INSERT INTO ${q(table)} (${colSql}) VALUES ${tuples.join(', ')}`, params);
      }
      summary.push({ table, copied: rows.length });
      console.log(`  ${table}: ${rows.length} rows`);
    }

    // Keep any auto-number columns in step with the copied data.
    const seqs = await newDb.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`,
    );
    for (const s of seqs.rows) {
      await newDb.query(
        `SELECT setval(pg_get_serial_sequence($1, $2), COALESCE((SELECT MAX(${q(s.column_name)}) FROM ${q(s.table_name)}), 1))`,
        [`public.${s.table_name}`, s.column_name],
      );
    }

    await newDb.query('COMMIT');
    const total = summary.reduce((sum, s) => sum + s.copied, 0);
    console.log(`\nDone. Copied ${total} rows across ${summary.length} tables into the new database.`);
  } catch (error) {
    await newDb.query('ROLLBACK');
    console.error('\nCopy failed, the NEW database was left unchanged:', error.message);
    process.exitCode = 1;
  } finally {
    await oldDb.end();
    await newDb.end();
  }
}

main().catch((error) => {
  console.error('Copy failed:', error.message);
  process.exit(1);
});
