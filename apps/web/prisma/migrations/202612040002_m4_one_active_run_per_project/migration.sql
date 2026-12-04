DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "automation_workflow_runs"
    WHERE status IN ('PENDING','RUNNING','RETRYING','WAITING','WAITING_FOR_APPROVAL','PAUSED')
    GROUP BY "organization_id","project_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one active workflow per project: duplicate active runs exist';
  END IF;
END $$;

CREATE UNIQUE INDEX "automation_workflow_runs_one_active_project"
  ON "automation_workflow_runs"("organization_id","project_id")
  WHERE status IN ('PENDING','RUNNING','RETRYING','WAITING','WAITING_FOR_APPROVAL','PAUSED');
