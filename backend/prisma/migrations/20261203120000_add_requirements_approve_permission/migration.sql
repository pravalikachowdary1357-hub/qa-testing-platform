-- requirements:approve was declared in seed.cjs and required by
-- POST /requirements/:id/review, but no migration ever created it, so on a
-- migrated (not re-seeded) database nobody could approve a requirement.
-- Idempotent: creates the permission if missing and grants it to the two
-- built-in roles the seed gives it to. Custom roles are untouched.

INSERT INTO "permissions" ("id", "key", "resource", "action", "description")
SELECT gen_random_uuid()::text, 'requirements:approve', 'requirements', 'approve',
       'Approve, reject or return requirements for rework'
WHERE NOT EXISTS (SELECT 1 FROM "permissions" p WHERE p."key" = 'requirements:approve');

INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'requirements:approve'
WHERE r."name" IN ('Test Manager', 'Product Owner')
  AND NOT EXISTS (
    SELECT 1 FROM "role_permissions" rp
    WHERE rp."role_id" = r."id" AND rp."permission_id" = p."id"
  );
