-- TS-SEC-13: encrypted, write-only credential vault. The database only ever
-- holds ciphertext (AES-256-GCM, key supplied by TESTSPHERE_VAULT_KEYS).

CREATE TYPE "CredentialKind" AS ENUM ('BEARER_TOKEN', 'BASIC_AUTH', 'API_KEY_HEADER', 'CUSTOM_HEADER');

CREATE TABLE "credential_vault_entries" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "test_target_id" TEXT,
  "name" TEXT NOT NULL,
  "kind" "CredentialKind" NOT NULL,
  -- header name used for API_KEY_HEADER / CUSTOM_HEADER (not secret)
  "header_name" TEXT,
  -- v1.<keyId>.<iv>.<tag>.<ciphertext>
  "ciphertext" TEXT NOT NULL,
  "key_id" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "created_by_user_id" TEXT,
  "rotated_at" TIMESTAMPTZ(3),
  "last_used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credential_vault_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "credential_vault_entries_organization_id_name_key"
  ON "credential_vault_entries"("organization_id", "name");
CREATE INDEX "credential_vault_entries_test_target_id_idx" ON "credential_vault_entries"("test_target_id");

ALTER TABLE "credential_vault_entries"
  ADD CONSTRAINT "credential_vault_entries_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credential_vault_entries"
  ADD CONSTRAINT "credential_vault_entries_test_target_id_fkey"
  FOREIGN KEY ("test_target_id") REFERENCES "test_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "credential_vault_entries"
  ADD CONSTRAINT "credential_vault_entries_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
