ALTER TABLE "automation_workflow_runs"
  ADD COLUMN "request_fingerprint" TEXT;

ALTER TABLE "automation_workflow_runs"
  ADD CONSTRAINT "automation_workflow_runs_request_fingerprint_chk"
  CHECK ("request_fingerprint" IS NULL OR "request_fingerprint" ~ '^[a-f0-9]{64}$');
