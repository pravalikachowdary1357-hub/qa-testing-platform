-- Undo of 20261217120000_add_user_mfa. Only run after setting MFA_ENABLED off.
-- Turning the switch off is enough to disable MFA; this just removes the columns.
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_secret";
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_enabled_at";
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_backup_codes";
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_last_step";
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_failed_attempts";
ALTER TABLE "users" DROP COLUMN IF EXISTS "mfa_locked_until";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261217120000_add_user_mfa';
