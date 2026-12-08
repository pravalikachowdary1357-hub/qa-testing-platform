-- TS-EXE-05: evidence files produced by an execution. The row stores only
-- metadata and the storage key; the bytes live in the configured storage
-- driver (local disk by default, S3-compatible when configured).

CREATE TYPE "EvidenceKind" AS ENUM ('REQUEST_RESPONSE', 'LOG', 'SCREENSHOT', 'HAR', 'REPORT', 'OTHER');

CREATE TABLE "execution_evidence" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT,
  "job_id" TEXT NOT NULL,
  "kind" "EvidenceKind" NOT NULL DEFAULT 'OTHER',
  "file_name" TEXT NOT NULL,
  "content_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "storage_driver" TEXT NOT NULL,
  "storage_key" TEXT NOT NULL,
  -- Bytes for the default 'database' storage driver (NULL for external drivers).
  "content" BYTEA,
  "retention_until" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "execution_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "execution_evidence_size_check" CHECK ("size_bytes" >= 0)
);
CREATE UNIQUE INDEX "execution_evidence_storage_driver_storage_key_key" ON "execution_evidence"("storage_driver", "storage_key");
CREATE INDEX "execution_evidence_job_id_idx" ON "execution_evidence"("job_id");
CREATE INDEX "execution_evidence_retention_until_idx" ON "execution_evidence"("retention_until");
ALTER TABLE "execution_evidence"
  ADD CONSTRAINT "execution_evidence_job_id_fkey"
  FOREIGN KEY ("job_id") REFERENCES "execution_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "execution_evidence"
  ADD CONSTRAINT "execution_evidence_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
