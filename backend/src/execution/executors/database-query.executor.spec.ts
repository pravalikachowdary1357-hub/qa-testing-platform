import { executeDatabaseTest, scrubDatabaseError, type DatabaseRunSpec } from './database-query.executor';

const spec = (over: Partial<DatabaseRunSpec> = {}): DatabaseRunSpec => ({
  connectionKey: 'demo', query: 'select 1', assertionType: 'ROW_COUNT_EQUALS', expectedValue: '1', ...over,
});
const env = { DB_TEST_DEMO_URL: 'postgresql://user:secret@localhost:5432/db' } as NodeJS.ProcessEnv;

function fakeClient(rows: unknown[][], opts: { failOn?: string } = {}) {
  const calls: string[] = [];
  const client = {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(async (q: unknown) => {
      const text = typeof q === 'string' ? q : (q as { text: string }).text;
      calls.push(text);
      if (opts.failOn && text.startsWith(opts.failOn)) throw new Error('connect ECONNREFUSED postgresql://user:secret@localhost:5432/db');
      return { rows: text.startsWith('SELECT') ? rows : [] };
    }),
    end: jest.fn().mockResolvedValue(undefined),
  };
  return { client, calls };
}

describe('executeDatabaseTest', () => {
  it('passes when the assertion holds and runs inside a READ ONLY transaction', async () => {
    const { client, calls } = fakeClient([[1]]);
    const r = await executeDatabaseTest(spec(), { env, createClient: () => client });
    expect(r.status).toBe('PASSED');
    expect(r.rowCount).toBe(1);
    expect(calls[0]).toBe('BEGIN READ ONLY');
    expect(calls[2]).toBe('ROLLBACK');
    expect(client.end).toHaveBeenCalled();
  });

  it('fails (not errors) when the assertion does not hold', async () => {
    const { client } = fakeClient([[1], [2]]);
    const r = await executeDatabaseTest(spec(), { env, createClient: () => client });
    expect(r.status).toBe('FAILED');
    expect(r.message).toMatch(/Returned 2 row/);
  });

  it('checks the first value', async () => {
    const { client } = fakeClient([['abc']]);
    const r = await executeDatabaseTest(spec({ assertionType: 'FIRST_VALUE_EQUALS', expectedValue: 'abc' }), { env, createClient: () => client });
    expect(r.status).toBe('PASSED');
  });

  it('refuses a non-SELECT query without connecting', async () => {
    const create = jest.fn();
    const r = await executeDatabaseTest(spec({ query: 'delete from users' }), { env, createClient: create });
    expect(r.status).toBe('ERROR');
    expect(r.message).toMatch(/SELECT/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses stacked statements and comments', async () => {
    for (const q of ['select 1; drop table x', 'select 1 -- hi', 'select /* x */ 1']) {
      const r = await executeDatabaseTest(spec({ query: q }), { env, createClient: jest.fn() });
      expect(r.status).toBe('ERROR');
    }
  });

  it('reports a missing connection without ever naming a URL', async () => {
    const r = await executeDatabaseTest(spec({ connectionKey: 'nope' }), { env: {} as NodeJS.ProcessEnv, createClient: jest.fn() });
    expect(r.status).toBe('ERROR');
    expect(r.message).toMatch(/DB_TEST_NOPE_URL/);
  });

  it('removes connection strings from error messages', async () => {
    const { client } = fakeClient([], { failOn: 'BEGIN' });
    const r = await executeDatabaseTest(spec(), { env, createClient: () => client });
    expect(r.status).toBe('ERROR');
    expect(r.message).not.toMatch(/secret/);
    expect(r.message).toMatch(/\[connection\]/);
    expect(client.end).toHaveBeenCalled();
  });

  it('stops when aborted', async () => {
    const ctrl = new AbortController();
    const client = {
      connect: jest.fn().mockResolvedValue(undefined),
      query: jest.fn(() => new Promise<{ rows: unknown[][] }>((_, reject) => { ctrl.signal.addEventListener('abort', () => reject(new Error('terminated'))); })),
      end: jest.fn().mockResolvedValue(undefined),
    };
    const p = executeDatabaseTest(spec(), { env, signal: ctrl.signal, createClient: () => client });
    setTimeout(() => ctrl.abort(), 20);
    const r = await p;
    expect(r.status).toBe('ERROR');
    expect(r.message).toBe('The run was stopped');
  });

  it('scrubs connection strings', () => {
    expect(scrubDatabaseError('bad postgres://u:p@h/db now')).toBe('bad [connection] now');
  });
});
