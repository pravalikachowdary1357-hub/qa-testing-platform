-- TS-SEC-16 / TS-SYS-02: audit rows can be scoped to an organisation.
-- Additive and nullable: existing rows are NOT rewritten (their organisation
-- stays NULL, i.e. "platform level / unknown"); only new rows carry it.

ALTER TABLE "audit_logs" ADD COLUMN "organization_id" TEXT;

CREATE INDEX "audit_logs_organization_id_created_at_idx"
  ON "audit_logs"("organization_id", "created_at");

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
