-- TS-SEC-11: registry of hosts an organisation may point tests at, with proof
-- of ownership. Environments may optionally link to a target.

CREATE TYPE "TestTargetStatus" AS ENUM ('PENDING', 'VERIFIED', 'SUSPENDED');
CREATE TYPE "TargetVerificationMethod" AS ENUM ('DNS_TXT', 'HTTP_FILE', 'ATTESTATION');

CREATE TABLE "test_targets" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "status" "TestTargetStatus" NOT NULL DEFAULT 'PENDING',
  "verification_method" "TargetVerificationMethod" NOT NULL DEFAULT 'DNS_TXT',
  "verification_token" TEXT NOT NULL,
  "verified_at" TIMESTAMPTZ(3),
  "verified_by_user_id" TEXT,
  "expires_at" TIMESTAMPTZ(3),
  "attestation_note" TEXT,
  "notes" TEXT,
  "created_by_user_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "test_targets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "test_targets_organization_id_host_key" ON "test_targets"("organization_id", "host");
CREATE INDEX "test_targets_organization_id_status_idx" ON "test_targets"("organization_id", "status");

ALTER TABLE "test_targets"
  ADD CONSTRAINT "test_targets_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "test_targets"
  ADD CONSTRAINT "test_targets_verified_by_user_id_fkey"
  FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "test_targets"
  ADD CONSTRAINT "test_targets_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Optional link; existing environments keep working without a target.
ALTER TABLE "environments" ADD COLUMN "test_target_id" TEXT;
CREATE INDEX "environments_test_target_id_idx" ON "environments"("test_target_id");
ALTER TABLE "environments"
  ADD CONSTRAINT "environments_test_target_id_fkey"
  FOREIGN KEY ("test_target_id") REFERENCES "test_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
