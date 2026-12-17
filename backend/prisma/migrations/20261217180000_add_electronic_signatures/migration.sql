-- Electronic signatures. Additive and safe: one new table, no existing table
-- or row is touched. Nothing writes to it until ESIGN_ENABLED=true is set on
-- the backend.
CREATE TABLE "electronic_signatures" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "reason" TEXT,
    "signer_user_id" TEXT NOT NULL,
    "signer_name" TEXT NOT NULL,
    "signer_email" TEXT NOT NULL,
    "signer_role" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "signature_hash" TEXT NOT NULL,
    "signed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "electronic_signatures_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "electronic_signatures_entity_type_entity_id_idx" ON "electronic_signatures"("entity_type", "entity_id");
CREATE INDEX "electronic_signatures_signer_user_id_idx" ON "electronic_signatures"("signer_user_id");
