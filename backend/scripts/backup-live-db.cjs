// Makes a private, READ-ONLY copy of the live database data as JSON files.
// It never changes the database and never prints the connection string.
//
// Run from the backend folder:
//   node scripts\backup-live-db.cjs
// Paste the connection string when asked (it is hidden while you type).
// Files go to %USERPROFILE%\.testsphere\backups\<date-time>\  (outside OneDrive).

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput;
    rl.question(question, (answer) => { rl._writeToOutput = write; rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
    rl._writeToOutput = (s) => { if (s.includes(question)) write.call(rl, s); };
  });
}

(async () => {
  let pg;
  try { pg = require('pg'); } catch { console.error('The "pg" package was not found. Run:  npm install  in the backend folder, then try again.'); process.exit(1); }

  const url = (await askHidden('Paste the live database connection string, then press Enter (hidden): ')).replace(/^["']|["']$/g, '');
  if (!/^postgres(ql)?:\/\//.test(url)) { console.error('That does not look like a Postgres connection string. Nothing was done.'); process.exit(1); }
  if (/localhost|127\.0\.0\.1/.test(url)) { console.error('That is a local database, not the live one. Nothing was done.'); process.exit(1); }

  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query('BEGIN READ ONLY');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(os.homedir(), '.testsphere', 'backups', stamp);
  fs.mkdirSync(dir, { recursive: true });

  const { rows: tables } = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name");
  const summary = [];
  for (const { table_name } of tables) {
    const { rows } = await client.query(`SELECT * FROM "public"."${table_name.replace(/"/g, '""')}"`);
    fs.writeFileSync(path.join(dir, `${table_name}.json`),
      JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2), 'utf8');
    summary.push(`${table_name}: ${rows.length} row(s)`);
  }
  await client.query('ROLLBACK');
  await client.end();

  fs.writeFileSync(path.join(dir, '_summary.txt'), summary.join('\n') + '\n', 'utf8');
  console.log(`Saved ${tables.length} table(s) to:\n  ${dir}`);
  console.log(summary.join('\n'));
  console.log('\nThis copy is private. Do not put it in OneDrive, email or chat.');
})().catch((e) => { console.error('Backup failed:', e && e.message ? e.message : String(e)); process.exit(1); });
