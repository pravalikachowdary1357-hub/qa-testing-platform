-- P0 permissions: test targets and credential vault.
-- Idempotent: creates the permission keys if missing and grants them to the
-- built-in roles named below. Roles that do not exist on this database are
-- skipped, custom roles are untouched, and nothing is ever revoked.
-- Additional roles can be given these keys later from Settings > Roles.

WITH wanted(key, resource, action, description) AS (VALUES
  ('targets:read', 'targets', 'read', 'View test targets and their verification status'),
  ('targets:write', 'targets', 'write', 'Create and edit test targets'),
  ('targets:manage', 'targets', 'manage', 'Verify, suspend and delete test targets'),
  ('credentials:read', 'credentials', 'read', 'View credential vault entries (names and fingerprints only, never values)'),
  ('credentials:manage', 'credentials', 'manage', 'Create, rotate and delete credential vault entries')
)
INSERT INTO "permissions" ("id", "key", "resource", "action", "description")
SELECT gen_random_uuid()::text, w.key, w.resource, w.action, w.description
FROM wanted w
WHERE NOT EXISTS (SELECT 1 FROM "permissions" p WHERE p."key" = w.key);

WITH grants(role_name, key) AS (VALUES
  ('Test Manager', 'targets:read'),
  ('Test Manager', 'targets:write'),
  ('Test Manager', 'targets:manage'),
  ('Test Manager', 'credentials:read'),
  ('Test Manager', 'credentials:manage'),
  ('Test Lead', 'targets:read'),
  ('Test Lead', 'targets:write'),
  ('Test Lead', 'credentials:read'),
  ('Tester', 'targets:read'),
  ('Automation Engineer', 'targets:read'),
  ('Database Test Engineer', 'targets:read')
)
INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM grants g
JOIN "roles" r ON r."name" = g.role_name
JOIN "permissions" p ON p."key" = g.key
WHERE NOT EXISTS (
  SELECT 1 FROM "role_permissions" rp WHERE rp."role_id" = r."id" AND rp."permission_id" = p."id"
);
