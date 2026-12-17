-- Two-step sign-in (MFA). Additive and safe: every new column is nullable or
-- has a default, so existing users and rows are not touched. Does nothing
-- until MFA_ENABLED=true is set on the backend.
ALTER TABLE "users" ADD COLUMN "mfa_secret" TEXT;
ALTER TABLE "users" ADD COLUMN "mfa_enabled_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD COLUMN "mfa_backup_codes" TEXT;
ALTER TABLE "users" ADD COLUMN "mfa_last_step" INTEGER;
ALTER TABLE "users" ADD COLUMN "mfa_failed_attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "mfa_locked_until" TIMESTAMPTZ(3);
