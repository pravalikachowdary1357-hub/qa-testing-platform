-- P1 permissions: execution jobs and evidence.
-- Idempotent: creates the permission keys if missing and grants them to the
-- built-in roles named below. Roles that do not exist on this database are
-- skipped, custom roles are untouched, and nothing is ever revoked.
-- Additional roles can be given these keys later from Settings > Roles.

WITH wanted(key, resource, action, description) AS (VALUES
  ('executions:read', 'executions', 'read', 'View execution jobs, logs and evidence'),
  ('executions:execute', 'executions', 'execute', 'Queue, cancel and retry execution jobs'),
  ('executions:manage', 'executions', 'manage', 'Manage execution limits and clear finished jobs'),
  ('evidence:read', 'evidence', 'read', 'Download execution evidence files')
)
INSERT INTO "permissions" ("id", "key", "resource", "action", "description")
SELECT gen_random_uuid()::text, w.key, w.resource, w.action, w.description
FROM wanted w
WHERE NOT EXISTS (SELECT 1 FROM "permissions" p WHERE p."key" = w.key);

WITH grants(role_name, key) AS (VALUES
  ('Test Manager', 'executions:read'),
  ('Test Manager', 'evidence:read'),
  ('Test Lead', 'executions:read'),
  ('Test Lead', 'evidence:read'),
  ('Tester', 'executions:read'),
  ('Tester', 'evidence:read'),
  ('Automation Engineer', 'executions:read'),
  ('Automation Engineer', 'evidence:read'),
  ('Database Test Engineer', 'executions:read'),
  ('Database Test Engineer', 'evidence:read'),
  ('Test Lead', 'executions:execute'),
  ('Tester', 'executions:execute'),
  ('Automation Engineer', 'executions:execute'),
  ('Database Test Engineer', 'executions:execute'),
  ('Test Manager', 'executions:execute'),
  ('Test Manager', 'executions:manage')
)
INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM grants g
JOIN "roles" r ON r."name" = g.role_name
JOIN "permissions" p ON p."key" = g.key
WHERE NOT EXISTS (
  SELECT 1 FROM "role_permissions" rp WHERE rp."role_id" = r."id" AND rp."permission_id" = p."id"
);
