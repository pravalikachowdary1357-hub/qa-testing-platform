import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchDefects } from '../api/defects';
import { fetchTestCases } from '../api/testCases';
import { fetchTestExecutions } from '../api/testExecutions';
import { fetchTestScenarios } from '../api/testScenarios';
import { fetchRequirements } from '../api/requirements';
import { fetchUsers } from '../api/users';
import { EMPTY_DATA } from './testAI';
import type { AiData, Person } from './testAI';

// Loads the data the rules read. Each call is skipped when the user lacks the
// read permission, and a failure of one call never breaks the others.
export function useAiData(productId: string | undefined, enabled: boolean) {
  const { hasPermission } = useAuth();
  const [data, setData] = useState<AiData>(EMPTY_DATA);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const pick = async <T,>(allowed: boolean, call: () => Promise<T[]>): Promise<T[]> => {
      if (!allowed) return [];
      try {
        return await call();
      } catch {
        return [];
      }
    };
    const [defects, testCases, executions, scenarios, requirements, users] = await Promise.all([
      pick(hasPermission('defects:read'), () => fetchDefects(productId)),
      pick(hasPermission('test_cases:read'), () => fetchTestCases(productId)),
      pick(hasPermission('test_executions:read'), () => fetchTestExecutions(productId)),
      pick(hasPermission('test_scenarios:read'), () => fetchTestScenarios(productId)),
      pick(hasPermission('requirements:read'), () => fetchRequirements(productId)),
      pick(hasPermission('users:read'), () => fetchUsers({ status: 'ACTIVE' })),
    ]);
    const people: Person[] = users.map((u) => ({ name: u.name, role: u.role?.name ?? '' }));
    if (people.length === 0) {
      // Without permission to list users, fall back to the people defects are assigned to.
      [...new Set(defects.map((d) => d.assignedTo).filter((n): n is string => Boolean(n)))].forEach((name) =>
        people.push({ name, role: 'Developer' }),
      );
    }
    setData({ defects, testCases, executions, scenarios, requirements, people });
    setLoading(false);
  }, [productId, hasPermission]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  return { data, loading, reload: load };
}
