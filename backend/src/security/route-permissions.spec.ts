import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Static guard against the commonest authorization bug: a new route added to a
// protected controller without @RequirePermission (PermissionsGuard lets a
// handler with no key through). Runs on source text, so it needs no database.

const SRC = join(__dirname, '..');
const HTTP = /^\s*@(Get|Post|Put|Patch|Delete)\(/;
// Handlers that are intentionally open to any signed-in user (own data) or to anyone.
const ALLOWED_WITHOUT_PERMISSION = new Set<string>([
  'auth/auth.controller.ts',
  'app.controller.ts',
  'my-work/my-work.controller.ts',
  'notifications/notifications.controller.ts',
]);
// Controllers authenticated by something other than a user session.
const NOT_USER_AUTH = new Set<string>(['execution/worker-gateway.controller.ts']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.controller.ts') ? [full] : [];
  });
}

describe('route permission coverage (new execution platform controllers)', () => {
  const NEW = ['targets/targets.controller.ts', 'credentials/credentials.controller.ts', 'execution/execution.controller.ts'];

  it.each(NEW)('%s: every route declares @RequirePermission and the class uses both guards', (rel) => {
    const text = readFileSync(join(SRC, rel), 'utf8');
    expect(text).toMatch(/@UseGuards\(AuthGuard, PermissionsGuard\)/);
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (!HTTP.test(line)) return;
      const next = lines.slice(i + 1, i + 4).join('\n');
      expect({ route: line.trim(), declared: /@RequirePermission\('[a-z_]+:[a-z]+'\)/.test(next) }).toEqual({
        route: line.trim(),
        declared: true,
      });
    });
  });

  it('worker gateway is closed by the service-token guard', () => {
    const text = readFileSync(join(SRC, 'execution/worker-gateway.controller.ts'), 'utf8');
    expect(text).toMatch(/@UseGuards\(WorkerTokenGuard\)/);
    expect(text).not.toMatch(/@RequirePermission/);
  });

  it('every other controller in the app is guarded or explicitly allow-listed (report of gaps)', () => {
    const gaps: string[] = [];
    for (const file of files(SRC)) {
      const rel = file.slice(SRC.length + 1).replace(/\\/g, '/');
      if (NOT_USER_AUTH.has(rel) || ALLOWED_WITHOUT_PERMISSION.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      if (!/@UseGuards\([^)]*AuthGuard/.test(text)) gaps.push(`${rel}: no AuthGuard`);
    }
    expect(gaps).toEqual([]);
  });

  it('permission keys used by the new controllers exist in seed.cjs and the migrations', () => {
    const seed = readFileSync(join(SRC, '..', 'prisma', 'seed.cjs'), 'utf8');
    for (const module of ['targets', 'credentials', 'executions', 'evidence']) expect(seed).toContain(`${module}:`);
    const used = new Set<string>();
    for (const rel of NEW) {
      for (const m of readFileSync(join(SRC, rel), 'utf8').matchAll(/@RequirePermission\('([a-z_]+:[a-z]+)'\)/g)) used.add(m[1]);
    }
    const migrations = [
      '20261204100300_p0_target_vault_permissions',
      '20261204110300_p1_execution_permissions',
    ].map((d) => readFileSync(join(SRC, '..', 'prisma', 'migrations', d, 'migration.sql'), 'utf8')).join('\n');
    for (const key of used) expect(migrations).toContain(`'${key}'`);
  });
});
