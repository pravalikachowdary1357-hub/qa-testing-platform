// Starts the execution worker from the compiled output, wherever Nest put it
// (dist/src/... when generated/ sits outside src/, dist/... otherwise).
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const candidates = ['dist/src/worker/main.js', 'dist/worker/main.js'].map((p) => join(__dirname, '..', p));
const entry = candidates.find((p) => existsSync(p));
if (!entry) {
  console.error('Worker build not found. Run `npx nest build` first.');
  process.exit(1);
}
require(entry);
