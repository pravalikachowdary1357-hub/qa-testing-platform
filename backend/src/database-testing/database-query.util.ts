import { BadRequestException } from '@nestjs/common';
import type { DatabaseAssertionType } from '../../generated/prisma/enums.js';

// Pure helpers shared by the inline "Run" (DatabaseTestingService) and the queued
// worker run. Keeping ONE copy means both paths enforce exactly the same rules.

export const ROW_CAP = 10000;
export const STATEMENT_TIMEOUT_MS = 10000;

// Only a single read-only statement is accepted. As a second line of defence
// the statement is also executed inside a READ ONLY transaction, so even a
// statement that slips past the check cannot change data.
export function validateReadOnlyQuery(raw: string): string {
  let q = raw.trim();
  if (q.endsWith(';')) q = q.slice(0, -1).trim();
  if (!q) throw new BadRequestException('Query is empty.');
  if (q.includes(';')) throw new BadRequestException('Only a single statement is allowed.');
  if (!/^(select|with)\b/i.test(q)) {
    throw new BadRequestException('Only SELECT queries (or WITH ... SELECT) are allowed.');
  }
  if (/--|\/\*/.test(q)) throw new BadRequestException('SQL comments are not allowed.');
  return q;
}

export function connectionEnvName(key: string): string {
  return `DB_TEST_${key.toUpperCase()}_URL`;
}

export function evaluateAssertion(
  type: DatabaseAssertionType,
  expected: string | null | undefined,
  rowCount: number,
  firstValue: string | null,
): { passed: boolean; message: string } {
  const exp = (expected ?? '').trim();
  const num = Number(exp);
  switch (type) {
    case 'ROW_COUNT_EQUALS':
      return { passed: rowCount === num, message: `Returned ${rowCount} row(s); expected exactly ${exp}.` };
    case 'ROW_COUNT_AT_LEAST':
      return { passed: rowCount >= num, message: `Returned ${rowCount} row(s); expected at least ${exp}.` };
    case 'ROW_COUNT_AT_MOST':
      return { passed: rowCount <= num, message: `Returned ${rowCount} row(s); expected at most ${exp}.` };
    case 'FIRST_VALUE_EQUALS': {
      const actual = firstValue ?? '(no value)';
      const shown = actual.length > 200 ? `${actual.slice(0, 200)}…` : actual;
      return { passed: firstValue !== null && firstValue === exp, message: `First value was "${shown}"; expected "${exp}".` };
    }
    default:
      return { passed: false, message: 'Unknown assertion type.' };
  }
}
