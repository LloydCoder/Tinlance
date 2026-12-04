import { createHash, randomUUID } from "node:crypto";
import { Prisma, ProjectWorkspaceStatus, WorkspaceReportStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { generateAssessmentReport } from "@/lib/workspace/report";
import { authorizeWorkflowStep } from "@/lib/security-gateway/workflow";
import { ensureProjectWorkspaceState } from "@/lib/workspace/service";
import { assertProjectTransition, assertReportTransition } from "@/lib/workspace/workflow";
import { assertIndependentApprover, canonicalWorkflowRequest, isCustomerVisibleFinding, isIndependentlyVerifiedRemediation, scheduledNextRunAt, validateWorkflowDefinition, validateWorkflowSignal, workflowDefinitionChecksum } from "./contracts";

export type AutomationStatus = "PENDING" | "RUNNING" | "WAITING" | "PAUSED" | "WAITING_FOR_APPROVAL" | "RETRYING" | "COMPLETED" | "FAILED" | "CANCELLED" | "EXPIRED";
export type StepStatus = "PENDING" | "RUNNING" | "WAITING" | "PAUSED" | "WAITING_FOR_APPROVAL" | "RETRYING" | "COMPLETED" | "FAILED" | "CANCELLED";
export type StepType = "SYSTEM" | "FDE" | "APPROVAL" | "CUSTOMER_INPUT";

type DefinitionStep = { key: string; type: StepType; domain?: string; capabilityId?: string; capabilityVersion?: string; policy?: string; retry?: { maxAttempts?: number; backoffSeconds?: number }; timeoutSeconds?: number };
type Definition = { maxDurationSeconds: number; maxSteps: number; steps: DefinitionStep[]; policies: { dryRun: boolean; externalWritesRequireApproval: boolean; customerDataUntrusted: boolean } };
type RunRow = { id: string; organization_id: string; project_id: string; assessment_id: string | null; playbook_id: string; playbook_version_id: string; status: AutomationStatus; trigger_type: string; initiating_actor_user_id: string | null; request_id: string; request_fingerprint: string | null; current_step: number; state: Record<string, unknown>; result: Record<string, unknown> | null; error_code: string | null; error_message: string | null; started_at: Date | null };
type StepRow = { id: string; workflow_run_id: string; step_key: string; ordinal: number; step_type: StepType; status: StepStatus; input: Record<string, unknown>; output: Record<string, unknown> | null; capability_id: string | null; capability_version: string | null; required_approval: boolean; authorization_decision: string | null };

const FDE_API_URL = process.env.FDE_API_URL ?? process.env.NEXT_PUBLIC_FDE_API_URL ?? "";
const FDE_SERVICE_TOKEN = process.env.FDE_SERVICE_TOKEN ?? "";

function json(value: unknown) { return JSON.stringify(value ?? {}); }
function hash(value: unknown) { return createHash("sha256").update(json(value)).digest("hex"); }
function now() { return new Date(); }

async function appendEvent(tx: Prisma.TransactionClient, run: RunRow, eventType: string, payload: unknown, stepKey?: string, actorType = "system", actorId?: string) {
  await tx.$executeRaw(Prisma.sql`INSERT INTO "automation_workflow_events" ("workflow_run_id","organization_id","event_type","step_key","actor_type","actor_id","request_id","payload") VALUES (${run.id},${run.organization_id},${eventType},${stepKey ?? null},${actorType},${actorId ?? null},${run.request_id},${json(payload)}::jsonb)`);
}

async function audit(tx: Prisma.TransactionClient, run: RunRow, action: string, metadata: unknown, actorId?: string) {
  await tx.$executeRaw(Prisma.sql`INSERT INTO "AuditEvent" ("id","organizationId","actorUserId","action","resourceType","resourceId","requestId","metadata") VALUES (${randomUUID()},${run.organization_id},${actorId ?? run.initiating_actor_user_id},${action},'WorkflowRun',${run.id},${run.request_id},${json(metadata)}::jsonb)`);
}

export async function startAutomation(input: {
  organizationId: string;
  projectId: string;
  assessmentId?: string;
  playbookSlug: string;
  playbookVersionId?: string;
  actorUserId: string;
  triggerType: string;
  idempotencyKey: string;
  requestId: string;
  input: Record<string, unknown>;
}) {
  if (!input.idempotencyKey || input.idempotencyKey.length > 255) throw new Error("invalid idempotency key");
  if (input.playbookSlug === "fde-technical-assessment" && !input.assessmentId) {
    throw new Error("assessment_id_required");
  }
  if (input.triggerType === "SCHEDULED" && !input.playbookVersionId) {
    throw new Error("scheduled_runs_require_pinned_playbook_version");
  }

  const requestFingerprint = createHash("sha256").update(canonicalWorkflowRequest(input)).digest("hex");
  const existing = await db.$queryRaw<RunRow[]>(Prisma.sql`
    SELECT * FROM "automation_workflow_runs"
    WHERE "organization_id"=${input.organizationId} AND "idempotency_key"=${input.idempotencyKey}
    LIMIT 1
  `);
  if (existing[0]) {
    if (existing[0].request_fingerprint && existing[0].request_fingerprint !== requestFingerprint) {
      throw new Error("idempotency_key_reused");
    }
    return existing[0];
  }

  const versions = input.playbookVersionId
    ? await db.$queryRaw<Array<{ playbook_id: string; playbook_version_id: string; definition: Definition; version: string; checksum: string }>>(Prisma.sql`
        SELECT p.id AS playbook_id,v.id AS playbook_version_id,v.definition,v.version,v.checksum
        FROM "automation_playbooks" p
        JOIN "automation_playbook_versions" v ON v.playbook_id=p.id
        WHERE (p."organization_id" IS NULL OR p."organization_id"=${input.organizationId})
          AND p.slug=${input.playbookSlug} AND p.status='ACTIVE' AND v.id=${input.playbookVersionId}
        ORDER BY (p."organization_id" IS NULL) ASC
        LIMIT 1
      `)
    : await db.$queryRaw<Array<{ playbook_id: string; playbook_version_id: string; definition: Definition; version: string; checksum: string }>>(Prisma.sql`
        SELECT p.id AS playbook_id,v.id AS playbook_version_id,v.definition,v.version,v.checksum
        FROM "automation_playbooks" p
        JOIN "automation_playbook_versions" v ON v.playbook_id=p.id
        WHERE (p."organization_id" IS NULL OR p."organization_id"=${input.organizationId})
          AND p.slug=${input.playbookSlug} AND p.status='ACTIVE' AND v."deprecated_at" IS NULL
        ORDER BY (p."organization_id" IS NULL) ASC,v."active_at" DESC
        LIMIT 1
      `);
  const version = versions[0];
  if (!version) throw new Error("playbook not available");
  if (workflowDefinitionChecksum(version.definition) !== version.checksum) throw new Error("playbook_definition_checksum_mismatch");
  validateWorkflowDefinition(version.definition);
  const hasSideEffects = version.definition.steps.some(step =>
    ["publish_report", "create_remediation", "close", "schedule_reassessment"].includes(step.key)
  );
  if (version.definition.policies.dryRun && hasSideEffects) throw new Error("dry_run_policy_blocks_side_effects");

  const project = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "Project" WHERE id=${input.projectId} AND "organizationId"=${input.organizationId} LIMIT 1
  `);
  if (!project[0]) throw new Error("project not found");

  const workspaceState = await ensureProjectWorkspaceState(input.projectId, input.organizationId);
  if (!workspaceState) throw new Error("project_workspace_state_not_found");
  if (input.triggerType === "SCHEDULED") {
    if (workspaceState.status !== ProjectWorkspaceStatus.COMPLETED) {
      throw new Error("scheduled_reassessment_requires_completed_project");
    }
  } else if (workspaceState.status !== ProjectWorkspaceStatus.ACTIVE) {
    throw new Error("project_not_active_for_new_assessment");
  }

  if (input.assessmentId) {
    const assessment = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT a.id
      FROM "Assessment" a
      JOIN "WorkspaceAssessment" wa ON wa."assessmentId"=a.id
      WHERE a.id=${input.assessmentId}
        AND a."organizationId"=${input.organizationId}
        AND wa."organizationId"=${input.organizationId}
        AND wa."projectId"=${input.projectId}
      LIMIT 1
    `);
    if (!assessment[0]) throw new Error("assessment_not_found_for_project");
  }

  const activeRuns = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "automation_workflow_runs"
    WHERE "organization_id"=${input.organizationId}
      AND "project_id"=${input.projectId}
      AND status IN ('PENDING','RUNNING','RETRYING','WAITING','WAITING_FOR_APPROVAL','PAUSED')
    LIMIT 1
  `);
  if (activeRuns[0]) throw new Error("workflow_already_active_for_project");

  const runId = randomUUID();
  const steps = version.definition.steps;
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "automation_workflow_runs"
          ("id","organization_id","project_id","assessment_id","playbook_id","playbook_version_id","status","trigger_type","initiating_actor_user_id","request_id","idempotency_key","request_fingerprint","state","started_at")
        VALUES
          (${runId},${input.organizationId},${input.projectId},${input.assessmentId ?? null},${version.playbook_id},
           ${version.playbook_version_id},'RUNNING',${input.triggerType},${input.actorUserId},${input.requestId},
           ${input.idempotencyKey},${requestFingerprint},${json(input.input)}::jsonb,${now()})
      `);
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "automation_workflow_steps"
            ("id","workflow_run_id","step_key","ordinal","step_type","capability_id","capability_version","required_approval","input")
          VALUES
            (${randomUUID()},${runId},${step.key},${i},${step.type},${step.capabilityId ?? null},
             ${step.capabilityVersion ?? null},${step.type === "APPROVAL"},'{}'::jsonb)
        `);
      }
      const run = {
        id: runId,
        organization_id: input.organizationId,
        project_id: input.projectId,
        assessment_id: input.assessmentId ?? null,
        playbook_id: version.playbook_id,
        playbook_version_id: version.playbook_version_id,
        request_id: input.requestId,
        initiating_actor_user_id: input.actorUserId,
      } as RunRow;
      if (input.triggerType === "SCHEDULED") {
        await transitionProjectState(tx, run, ProjectWorkspaceStatus.ASSESSMENT);
      }
      await appendEvent(tx, run, "WORKFLOW_STARTED", {
        playbook: input.playbookSlug,
        version: version.version,
        triggerType: input.triggerType,
        pinnedVersion: Boolean(input.playbookVersionId),
      });
      await audit(tx, run, "WORKFLOW_STARTED", { playbook: input.playbookSlug, version: version.version }, input.actorUserId);
    });
  } catch (error) {
    const duplicate = await db.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs"
      WHERE "organization_id"=${input.organizationId} AND "idempotency_key"=${input.idempotencyKey}
      LIMIT 1
    `);
    if (duplicate[0]) {
      if (duplicate[0].request_fingerprint && duplicate[0].request_fingerprint !== requestFingerprint) {
        throw new Error("idempotency_key_reused");
      }
      return duplicate[0];
    }
    const active = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "automation_workflow_runs"
      WHERE "organization_id"=${input.organizationId}
        AND "project_id"=${input.projectId}
        AND status IN ('PENDING','RUNNING','RETRYING','WAITING','WAITING_FOR_APPROVAL','PAUSED')
      LIMIT 1
    `);
    if (active[0]) throw new Error("workflow_already_active_for_project");
    throw error;
  }
  return (await db.$queryRaw<RunRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_runs" WHERE id=${runId}`))[0];
}

async function loadDefinition(run: RunRow): Promise<Definition> {
  const rows = await db.$queryRaw<Array<{ definition: Definition; checksum: string }>>(Prisma.sql`SELECT definition,checksum FROM "automation_playbook_versions" WHERE id=${run.playbook_version_id}`);
  if (!rows[0]) throw new Error("workflow definition missing");
  const definition = rows[0].definition;
  if (workflowDefinitionChecksum(definition) !== rows[0].checksum) throw new Error("playbook_definition_checksum_mismatch");
  validateWorkflowDefinition(definition);
  const step = definition.steps[run.current_step];
  if (step && run.initiating_actor_user_id) {
    const decision = await authorizeWorkflowStep({
      organizationId: run.organization_id,
      actorUserId: run.initiating_actor_user_id,
      action: `workflow.step.${step.key}`,
      resourceType: step.type === "FDE" ? "FDECapability" : "WorkflowStep",
      resourceId: step.capabilityId ?? run.id,
      requestId: run.request_id,
      stepKey: step.key,
    });
    if (decision.decision !== "ALLOW") throw new Error(`M7_WORKFLOW_${decision.decision}:${decision.reasonCode}`);
  } else if (step && !run.initiating_actor_user_id) {
    throw new Error("M7_WORKFLOW_DENY:WORKFLOW_ACTOR_REQUIRED");
  }
  return definition;
}

async function fdeExecute(run: RunRow, step: StepRow, state: Record<string, unknown>, definitionStep: DefinitionStep) {
  if (!FDE_API_URL || !FDE_SERVICE_TOKEN) throw new Error("FDE gateway is not configured");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), (definitionStep.timeoutSeconds ?? 120) * 1000);
  try {
    const payload = { scope: state.scope ?? {}, context: state.context ?? {}, parameters: state.parameters ?? {}, workflowRunId: run.id, workflowStepId: step.id, capabilityId: definitionStep.capabilityId, capabilityVersion: definitionStep.capabilityVersion };
    const response = await fetch(`${FDE_API_URL.replace(/\/$/, "")}/v1/${definitionStep.domain ?? "cybersecurity"}/execute`, { method: "POST", signal: controller.signal, headers: { "content-type": "application/json", authorization: `Bearer ${FDE_SERVICE_TOKEN}`, "x-request-id": run.request_id, "Idempotency-Key": `${run.id}:${step.step_key}` }, body: JSON.stringify({ tenant_id: run.organization_id, payload }) });
    const body = await response.json().catch(() => null);
    if (!response.ok) { const error = new Error(typeof body?.detail === "string" ? body.detail : `FDE gateway returned ${response.status}`); (error as Error & { retryable?: boolean }).retryable = response.status === 429 || response.status >= 500; throw error; }
    return body;
  } finally { clearTimeout(timeout); }
}

function extractFindings(result: Record<string, unknown>) {
  const candidates = [result.findings, result.issues, result.vulnerabilities, (result.result as Record<string, unknown> | undefined)?.findings];
  const raw = candidates.find(Array.isArray) as unknown[] | undefined;
  return (raw ?? []).slice(0, 100).map((item, index) => {
    const value = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const severity = String(value.severity ?? "MEDIUM").toUpperCase();
    return { title: String(value.title ?? value.name ?? `Automated finding ${index + 1}`), description: String(value.description ?? value.summary ?? "Finding produced by the FDE Mastery capability."), category: String(value.category ?? "FDE"), severity: ["CRITICAL","HIGH","MEDIUM","LOW","INFO"].includes(severity) ? severity : "MEDIUM", recommendation: String(value.recommendation ?? value.remediation ?? "Review and remediate the identified condition."), affectedAsset: value.affectedAsset ? String(value.affectedAsset) : null };
  });
}

async function executeStep(run: RunRow, step: StepRow, definitionStep: DefinitionStep) {
  const state = run.state ?? {};
  if (step.step_type === "FDE") return fdeExecute(run, step, state, definitionStep);
  if (step.step_type === "APPROVAL") return { approved: true };
  if (step.step_key === "validate_scope") { if (!state.scope || typeof state.scope !== "object") throw new Error("assessment scope is required"); return { validated: true }; }
  if (step.step_key === "persist_result") return { persisted: true };
  if (step.step_key === "generate_findings") return { findings: extractFindings((state.fdeResult as Record<string, unknown>) ?? {}) };
  if (step.step_key === "request_evidence") return state.customerEvidenceId ? { evidenceId: String(state.customerEvidenceId) } : { waitingForInput: true };
  if (step.step_key === "draft_report") {
    const findings = await db.$queryRaw<Array<{ id: string; visibility: string }>>(Prisma.sql`
      SELECT id,visibility
      FROM "WorkspaceFinding"
      WHERE "organizationId"=${run.organization_id}
        AND "projectId"=${run.project_id}
        AND "assessmentId"=${run.assessment_id ?? ""}
        AND "idempotencyKey" LIKE ${`${run.id}:finding:%`}
      ORDER BY id
    `);
    if (findings.some(finding => !isCustomerVisibleFinding({ visibility: finding.visibility }))) {
      return { waitingForInput: true };
    }
    return { drafted: true };
  }
  if (step.step_key === "publish_report") return { published: true };
  if (step.step_key === "create_remediation") return { remediationCreated: true };
  if (step.step_key === "verification") {
    const remediations = await db.$queryRaw<Array<{
      id: string;
      remediation_status: string;
      owner_user_id: string | null;
      finding_status: string;
      verification_result: string | null;
      verifier_user_id: string | null;
    }>>(Prisma.sql`
      SELECT r.id,
        r.status AS remediation_status,
        r."ownerUserId" AS owner_user_id,
        f.status AS finding_status,
        v.result AS verification_result,
        v."verifierUserId" AS verifier_user_id
      FROM "WorkspaceRemediation" r
      JOIN "WorkspaceFinding" f
        ON f.id=r."findingId" AND f."organizationId"=r."organizationId"
      LEFT JOIN LATERAL (
        SELECT result,"verifierUserId"
        FROM "WorkspaceVerification"
        WHERE "remediationId"=r.id
        ORDER BY "createdAt" DESC
        LIMIT 1
      ) v ON TRUE
      WHERE r."organizationId"=${run.organization_id}
        AND r."projectId"=${run.project_id}
        AND f."idempotencyKey" LIKE ${`${run.id}:finding:%`}
      ORDER BY r.id
    `);
    if (remediations.some(remediation => !isIndependentlyVerifiedRemediation({
      remediationStatus: remediation.remediation_status,
      findingStatus: remediation.finding_status,
      verificationResult: remediation.verification_result,
      ownerUserId: remediation.owner_user_id,
      verifierUserId: remediation.verifier_user_id,
    }))) return { waitingForInput: true };
    return { verifiedRemediationIds: remediations.map(remediation => remediation.id) };
  }
  if (step.step_key === "close") return { closed: true };
  if (step.step_key === "schedule_reassessment") return { scheduled: true };
  return {};
}

async function transitionProjectState(tx: Prisma.TransactionClient, run: RunRow, to: ProjectWorkspaceStatus) {
  const rows = await tx.$queryRaw<Array<{ id: string; status: ProjectWorkspaceStatus }>>(Prisma.sql`
    SELECT id,status FROM "ProjectWorkspaceState"
    WHERE "projectId"=${run.project_id} AND "organizationId"=${run.organization_id}
    FOR UPDATE
  `);
  const state = rows[0];
  if (!state) throw new Error("project_workspace_state_not_found");
  if (state.status === to) return;
  assertProjectTransition(state.status, to);
  const updated = await tx.$executeRaw(Prisma.sql`
    UPDATE "ProjectWorkspaceState"
    SET status=${to},
      "completedAt"=CASE WHEN ${to}='COMPLETED' THEN ${now()} WHEN ${to}='ASSESSMENT' THEN NULL ELSE "completedAt" END,
      "updatedAt"=${now()}
    WHERE id=${state.id} AND "organizationId"=${run.organization_id} AND status=${state.status}
  `);
  if (updated !== 1) throw new Error("project_transition_race");
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "AuditEvent" ("id","organizationId","actorUserId","action","resourceType","resourceId","requestId","metadata")
    VALUES (${randomUUID()},${run.organization_id},${run.initiating_actor_user_id},'PROJECT_STATE_CHANGED','project',${run.project_id},${run.request_id},${json({ from: state.status, to })}::jsonb)
  `);
}

export async function persistStepOutcome(tx: Prisma.TransactionClient, run: RunRow, step: StepRow, output: Record<string, unknown>, definitionStep: DefinitionStep) {
  if (step.step_key === "validate_scope") await transitionProjectState(tx, run, ProjectWorkspaceStatus.ASSESSMENT);
  if (step.step_key === "generate_findings") await transitionProjectState(tx, run, ProjectWorkspaceStatus.FINDINGS_REVIEW);
  if (step.step_key === "draft_report") await transitionProjectState(tx, run, ProjectWorkspaceStatus.REPORTING);
  if (step.step_key === "create_remediation") await transitionProjectState(tx, run, ProjectWorkspaceStatus.REMEDIATION);

  if (step.step_key === "execute_fde") {
    await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET state=state || ${json({ fdeResult: output })}::jsonb,"next_run_at"=NULL,"updated_at"=${now()} WHERE id=${run.id}`);
    await tx.$executeRaw(Prisma.sql`INSERT INTO "automation_artifacts" ("id","workflow_run_id","step_id","organization_id","project_id","type","resource_type","resource_id","provenance","content_hash") VALUES (${randomUUID()},${run.id},${step.id},${run.organization_id},${run.project_id},'FDE_EXECUTION','FDE_CAPABILITY',${definitionStep.capabilityId ?? null},${json({ capabilityId: definitionStep.capabilityId, capabilityVersion: definitionStep.capabilityVersion, domain: definitionStep.domain, requestId: run.request_id })}::jsonb,${hash(output)})`);
  }
  if (step.step_key === "generate_findings") {
    const findings = Array.isArray(output.findings) ? output.findings : [];
    for (let i = 0; i < findings.length; i++) {
      const f = findings[i] as Record<string, unknown>;
      const idempotency = `${run.id}:finding:${i}:${hash(f).slice(0,16)}`;
      await tx.$executeRaw(Prisma.sql`INSERT INTO "WorkspaceFinding" ("id","organizationId","projectId","assessmentId","title","description","category","severity","status","recommendation","visibility","authorship","idempotencyKey") VALUES (${randomUUID()},${run.organization_id},${run.project_id},${run.assessment_id ?? ""},${String(f.title)},${String(f.description)},${String(f.category)},${String(f.severity)},'DRAFT_INTERNAL',${String(f.recommendation)},'TINLANCE_INTERNAL','AI_ASSISTED',${idempotency}) ON CONFLICT ("idempotencyKey") DO NOTHING`);
    }
    await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET state=state || ${json({ findings })}::jsonb,"updated_at"=${now()} WHERE id=${run.id}`);
    await audit(tx, run, "WORKSPACE_FINDINGS_GENERATED", { count: findings.length });
  }
  if (step.step_key === "request_evidence") {
    const evidenceId = stateValue(run, "customerEvidenceId");
    if (typeof evidenceId !== "string") throw new Error("customer_evidence_missing");
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "WorkspaceEvidenceRequest"
        ("id","organizationId","projectId","assessmentId","title","description","requestedType","requestedByUserId","status","submittedEvidenceId")
      VALUES
        (${`${run.id}:evidence-request`},${run.organization_id},${run.project_id},${run.assessment_id ?? null},
         'M4 automated assessment evidence','Provide supporting evidence required to validate the automated assessment output.',
         'assessment-evidence',${run.initiating_actor_user_id},'SUBMITTED',${evidenceId})
      ON CONFLICT ("id") DO UPDATE
        SET status='SUBMITTED',"submittedEvidenceId"=EXCLUDED."submittedEvidenceId","updatedAt"=${now()}
    `);
    await audit(tx, run, "WORKSPACE_EVIDENCE_SUBMITTED", { evidenceRequestId: `${run.id}:evidence-request`, evidenceId });
  }
  if (step.step_key === "draft_report") {
    const findings = await tx.$queryRaw<Array<{ id: string; title: string; description: string; severity: string; category: string; affectedAsset: string | null; recommendation: string }>>(Prisma.sql`
      SELECT id,title,description,severity,category,"affectedAsset",recommendation
      FROM "WorkspaceFinding"
      WHERE "organizationId"=${run.organization_id}
        AND "projectId"=${run.project_id}
        AND "assessmentId"=${run.assessment_id ?? ""}
        AND visibility='CUSTOMER'
      ORDER BY "createdAt"
    `);
    const evidence = await tx.$queryRaw<Array<{ id: string; title: string; contentHash: string; type: string }>>(Prisma.sql`
      SELECT id,title,"contentHash",type
      FROM "WorkspaceEvidence"
      WHERE "organizationId"=${run.organization_id}
        AND "projectId"=${run.project_id}
        AND ("assessmentId" IS NULL OR "assessmentId"=${run.assessment_id})
        AND "integrityStatus"='VERIFIED'
        AND visibility IN ('CUSTOMER','CUSTOMER_CONFIDENTIAL')
        AND classification IN ('CUSTOMER','CUSTOMER_CONFIDENTIAL')
      ORDER BY "createdAt"
    `);
    const remediation = await tx.$queryRaw<Array<{ findingId: string; title: string; status: string; priority: string }>>(Prisma.sql`
      SELECT r."findingId",r.title,r.status,r.priority
      FROM "WorkspaceRemediation" r
      JOIN "WorkspaceFinding" f ON f.id=r."findingId" AND f."organizationId"=r."organizationId"
      WHERE r."organizationId"=${run.organization_id}
        AND r."projectId"=${run.project_id}
        AND f."assessmentId"=${run.assessment_id ?? ""}
        AND f.visibility='CUSTOMER'
      ORDER BY r."createdAt"
    `);
    const projectRows = await tx.$queryRaw<Array<{ name: string }>>(Prisma.sql`
      SELECT name FROM "Project"
      WHERE id=${run.project_id} AND "organizationId"=${run.organization_id}
      LIMIT 1
    `);
    const report = generateAssessmentReport({ title: "FDE Automated Technical Assessment", projectName: projectRows[0]?.name ?? run.project_id, assessmentType: "FDE Technical Assessment", assessmentPeriod: new Date().toISOString(), objective: "Automated assessment executed through the canonical Tinlance FDE API boundary.", methodology: "Validated scope → FDE Mastery triage → reviewed customer-visible findings → assessment-scoped evidence → human approval.", findings, evidence, remediation, limitations: "Automation output is not a certification; consequential publication remains human-controlled." });
    const reportId = randomUUID();
    await tx.$executeRaw(Prisma.sql`INSERT INTO "WorkspaceReport" ("id","organizationId","projectId","assessmentId","title","type","currentVersion","status","summary","generatedAt","contentHash","idempotencyKey") VALUES (${reportId},${run.organization_id},${run.project_id},${run.assessment_id ?? null},'FDE Automated Technical Assessment','AUTOMATED_FDE',1,'DRAFT','Draft generated by M4 automation.',${now()},${report.contentHash},${`${run.id}:report`}) ON CONFLICT ("idempotencyKey") DO NOTHING`);
    const reportRows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "WorkspaceReport" WHERE "idempotencyKey"=${`${run.id}:report`} LIMIT 1`);
    const finalReportId = reportRows[0]?.id ?? reportId;
    await tx.$executeRaw(Prisma.sql`INSERT INTO "WorkspaceReportVersion" ("id","reportId","version","content","contentHash","createdByUserId") VALUES (${randomUUID()},${finalReportId},1,${report.content},${report.contentHash},${run.initiating_actor_user_id}) ON CONFLICT ("reportId","version") DO NOTHING`);
    await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET state=state || ${json({ reportId: finalReportId })}::jsonb,"updated_at"=${now()} WHERE id=${run.id}`);
    await audit(tx, run, "WORKSPACE_REPORT_DRAFTED", { reportId: finalReportId, contentHash: report.contentHash });
  }
  if (step.step_key === "publish_report") {
    const reportId = stateValue(run, "reportId");
    if (typeof reportId !== "string") throw new Error("workflow_report_missing");
    const reports = await tx.$queryRaw<Array<{ id: string; status: WorkspaceReportStatus }>>(Prisma.sql`
      SELECT id,status FROM "WorkspaceReport"
      WHERE id=${reportId} AND "organizationId"=${run.organization_id}
      FOR UPDATE
    `);
    const report = reports[0];
    if (!report) throw new Error("workflow_report_not_found");
    assertReportTransition(report.status, WorkspaceReportStatus.PUBLISHED);
    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "WorkspaceReport"
      SET status='PUBLISHED',"publishedAt"=${now()},"publishedByUserId"=${String(stateValue(run, "reportApprovedByUserId") ?? "")},"updatedAt"=${now()}
      WHERE id=${reportId} AND "organizationId"=${run.organization_id} AND status='APPROVED'
    `);
    if (updated !== 1) throw new Error("report_publish_race");
    const publishedByUserId = stateValue(run, "reportApprovedByUserId");
    if (typeof publishedByUserId !== "string") throw new Error("report_approval_actor_missing");
    await audit(tx, run, "WORKSPACE_REPORT_PUBLISHED", { reportId, publishedByUserId }, publishedByUserId);
  }
  if (step.step_key === "create_remediation") {
    const findings = await tx.$queryRaw<Array<{ id: string; title: string; recommendation: string; severity: string }>>(Prisma.sql`
      SELECT id,title,recommendation,severity
      FROM "WorkspaceFinding"
      WHERE "organizationId"=${run.organization_id}
        AND "projectId"=${run.project_id}
        AND "assessmentId"=${run.assessment_id ?? ""}
        AND visibility='CUSTOMER'
        AND status IN ('CUSTOMER_VISIBLE','OPEN','ACKNOWLEDGED','IN_PROGRESS','REMEDIATED','VERIFICATION_PENDING')
    `);
    let createdRemediations = 0;
    for (const finding of findings) {
      createdRemediations += await tx.$executeRaw(Prisma.sql`
        INSERT INTO "WorkspaceRemediation"
          ("id","organizationId","projectId","findingId","title","description","priority","status","idempotencyKey")
        SELECT ${randomUUID()},${run.organization_id},${run.project_id},f.id,
          ${`Remediate: ${finding.title}`},${finding.recommendation},${finding.severity},'OPEN',${`${run.id}:remediation:${finding.id}`}
        FROM "WorkspaceFinding" f
        WHERE f.id=${finding.id}
          AND f."organizationId"=${run.organization_id}
          AND f."projectId"=${run.project_id}
          AND NOT EXISTS (
            SELECT 1 FROM "WorkspaceRemediation" existing
            WHERE existing."findingId"=f.id
              AND existing."organizationId"=f."organizationId"
              AND existing.status NOT IN ('VERIFIED','CLOSED')
          )
        ON CONFLICT ("idempotencyKey") DO NOTHING
      `);
    }
    await audit(tx, run, "WORKSPACE_REMEDIATIONS_CREATED", { count: createdRemediations });
  }
  if (step.step_key === "verification") {
    const remediations = await tx.$queryRaw<Array<{
      id: string;
      remediation_status: string;
      owner_user_id: string | null;
      finding_status: string;
      verification_result: string | null;
      verifier_user_id: string | null;
    }>>(Prisma.sql`
      SELECT r.id,
        r.status AS remediation_status,
        r."ownerUserId" AS owner_user_id,
        f.status AS finding_status,
        v.result AS verification_result,
        v."verifierUserId" AS verifier_user_id
      FROM "WorkspaceRemediation" r
      JOIN "WorkspaceFinding" f
        ON f.id=r."findingId" AND f."organizationId"=r."organizationId"
      LEFT JOIN LATERAL (
        SELECT result,"verifierUserId"
        FROM "WorkspaceVerification"
        WHERE "remediationId"=r.id
        ORDER BY "createdAt" DESC
        LIMIT 1
      ) v ON TRUE
      WHERE r."organizationId"=${run.organization_id}
        AND r."projectId"=${run.project_id}
        AND f."idempotencyKey" LIKE ${`${run.id}:finding:%`}
      ORDER BY r.id
      FOR UPDATE OF r
    `);
    const verifiedIds = remediations
      .filter(remediation => isIndependentlyVerifiedRemediation({
        remediationStatus: remediation.remediation_status,
        findingStatus: remediation.finding_status,
        verificationResult: remediation.verification_result,
        ownerUserId: remediation.owner_user_id,
        verifierUserId: remediation.verifier_user_id,
      }))
      .map(remediation => remediation.id);
    if (verifiedIds.length !== remediations.length) throw new Error("independent_verification_pending");
    const suppliedIds = Array.isArray(output.verifiedRemediationIds) ? output.verifiedRemediationIds : [];
    if (suppliedIds.length !== verifiedIds.length || suppliedIds.some((id, index) => id !== verifiedIds[index])) {
      throw new Error("independent_verification_output_mismatch");
    }
    await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET state=state || ${json({ verifiedRemediationIds: verifiedIds })}::jsonb,"updated_at"=${now()}
      WHERE id=${run.id}
    `);
    await transitionProjectState(tx, run, ProjectWorkspaceStatus.VERIFICATION);
  }
  if (step.step_key === "close") await transitionProjectState(tx, run, ProjectWorkspaceStatus.COMPLETED);
  if (step.step_key === "schedule_reassessment") {
    const scheduleId = stateValue(run, "scheduleId");
    if (typeof scheduleId === "string") {
      const schedules = await tx.$queryRaw<Array<{ interval_seconds: number }>>(Prisma.sql`
        SELECT "interval_seconds"
        FROM "automation_schedules"
        WHERE id=${scheduleId}
          AND "organization_id"=${run.organization_id}
          AND "active_run_id"=${run.id}
        FOR UPDATE
      `);
      const intervalSeconds = schedules[0]?.interval_seconds;
      if (typeof intervalSeconds !== "number" || !Number.isSafeInteger(intervalSeconds) || intervalSeconds < 3600) {
        throw new Error("reassessment_schedule_interval_invalid");
      }
      const next = scheduledNextRunAt(intervalSeconds, now());
      const updated = await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_schedules"
        SET status='ACTIVE',
          "last_run_at"=${now()},
          "next_run_at"=${next},
          "active_run_id"=NULL,
          "lease_owner"=NULL,
          "lease_expires_at"=NULL,
          "last_error"=NULL,
          "failure_count"=0,
          "updated_at"=${now()}
        WHERE id=${scheduleId}
          AND "organization_id"=${run.organization_id}
          AND "active_run_id"=${run.id}
      `);
      if (updated !== 1) throw new Error("reassessment_schedule_ownership_mismatch");
      await audit(tx, run, "WORKSPACE_REASSESSMENT_SCHEDULED", { scheduleId, intervalSeconds, nextRunAt: next.toISOString() });
    } else {
      const intervalSeconds = 90 * 24 * 60 * 60;
      const next = scheduledNextRunAt(intervalSeconds, now());
      const created = await tx.$executeRaw(Prisma.sql`
        INSERT INTO "automation_schedules"
          ("id","organization_id","project_id","playbook_id","playbook_version_id","interval_seconds","timezone","status","next_run_at","idempotency_seed","created_by_user_id")
        VALUES
          (${randomUUID()},${run.organization_id},${run.project_id},${run.playbook_id},${run.playbook_version_id},
           ${intervalSeconds},'UTC','ACTIVE',${next},${`${run.project_id}:${run.playbook_id}:90d`},${run.initiating_actor_user_id})
        ON CONFLICT DO NOTHING
      `);
      if (created === 1) await audit(tx, run, "WORKSPACE_REASSESSMENT_SCHEDULED", { intervalSeconds, nextRunAt: next.toISOString() });
    }
  }
}
function stateValue(run: RunRow, key: string) { return (run.state ?? {})[key]; }

export async function workerTick(workerId: string, limit = 1) {
  const processed: string[] = [];
  for (let i = 0; i < Math.min(limit, 10); i++) {
    const claimed = await db.$queryRaw<RunRow[]>(Prisma.sql`WITH candidate AS (SELECT id FROM "automation_workflow_runs" WHERE status IN ('PENDING','RUNNING','RETRYING','WAITING','WAITING_FOR_APPROVAL') AND (lease_expires_at IS NULL OR lease_expires_at < ${now()}) AND (next_run_at IS NULL OR next_run_at <= ${now()}) ORDER BY updated_at ASC FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE "automation_workflow_runs" r SET "lease_owner"=${workerId},"lease_expires_at"=${new Date(Date.now()+600000)},"updated_at"=${now()},status=CASE WHEN r.status='PENDING' THEN 'RUNNING' ELSE r.status END FROM candidate WHERE r.id=candidate.id RETURNING r.*`);
    const run = claimed[0]; if (!run) break;
    try { await processRun(run); processed.push(run.id); } catch (error) { await failRun(run, error); }
    await db.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET "lease_owner"=NULL,"lease_expires_at"=NULL,"updated_at"=${now()} WHERE id=${run.id} AND "lease_owner"=${workerId}`);
  }
  return processed;
}

async function expireRun(run: RunRow, maxDurationSeconds: number) {
  await db.$transaction(async tx => {
    const rows = await tx.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE
    `);
    const fresh = rows[0];
    if (!fresh || !["RUNNING", "WAITING", "RETRYING", "WAITING_FOR_APPROVAL"].includes(fresh.status)) return;
    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET status='EXPIRED',"error_code"='WORKFLOW_DURATION_EXCEEDED',
        "error_message"='Workflow exceeded its configured maximum duration.',
        "completed_at"=${now()},"next_run_at"=NULL,"updated_at"=${now()}
      WHERE id=${run.id} AND status IN ('RUNNING','WAITING','RETRYING','WAITING_FOR_APPROVAL')
    `);
    if (updated !== 1) return;
    const scheduleId = stateValue(fresh, "scheduleId");
    if (typeof scheduleId === "string") {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_schedules"
        SET status='PAUSED',"last_error"='workflow_duration_exceeded',"failure_count"="failure_count"+1,
          "lease_owner"=NULL,"lease_expires_at"=NULL,"updated_at"=${now()}
        WHERE id=${scheduleId} AND "organization_id"=${fresh.organization_id} AND "active_run_id"=${fresh.id}
      `);
    }
    await appendEvent(tx, fresh, "WORKFLOW_EXPIRED", { maxDurationSeconds });
    await audit(tx, fresh, "WORKFLOW_EXPIRED", { maxDurationSeconds });
  });
}

async function processRun(run: RunRow) {
  const definition = await loadDefinition(run);
  if (run.started_at && Date.now() - new Date(run.started_at).getTime() > definition.maxDurationSeconds * 1000) {
    await expireRun(run, definition.maxDurationSeconds);
    return;
  }
  const stepDef = definition.steps[run.current_step];
  if (stepDef && definition.policies.dryRun &&
      ["publish_report", "create_remediation", "close", "schedule_reassessment"].includes(stepDef.key)) {
    throw new Error("dry_run_policy_blocks_side_effect");
  }
  if (!stepDef) {
    await db.$transaction(async tx => {
      const fresh = (await tx.$queryRaw<RunRow[]>(Prisma.sql`
        SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE
      `))[0];
      if (!fresh || !["RUNNING", "WAITING", "RETRYING"].includes(fresh.status)) return;
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_runs"
        SET status='COMPLETED',result=${json({ completed: true })}::jsonb,
          "completed_at"=${now()},"next_run_at"=NULL,"updated_at"=${now()}
        WHERE id=${run.id} AND status IN ('RUNNING','WAITING','RETRYING')
      `);
      await appendEvent(tx, fresh, "WORKFLOW_COMPLETED", { completed: true });
      await audit(tx, fresh, "WORKFLOW_COMPLETED", { completed: true });
    });
    return;
  }
  const steps = await db.$queryRaw<StepRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_steps" WHERE "workflow_run_id"=${run.id} AND "step_key"=${stepDef.key} LIMIT 1`); const step=steps[0]; if(!step) throw new Error("workflow step missing");
  if (step.status === "COMPLETED") {
    await db.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET "current_step"="current_step"+1,status='RUNNING',"next_run_at"=NULL,"updated_at"=${now()}
      WHERE id=${run.id} AND status IN ('RUNNING','WAITING','RETRYING')
    `);
    return;
  }
  if (step.step_type === "APPROVAL") {
    const approvals = await db.$queryRaw<Array<{ status: string }>>(Prisma.sql`SELECT status FROM "automation_approvals" WHERE "step_id"=${step.id} LIMIT 1`);
    if (approvals[0]?.status === "APPROVED") { await completeStep(run,step,{approved:true},stepDef); return; }
    if (approvals[0]?.status === "REJECTED") throw new Error("approval rejected");
    if (!approvals[0]) await db.$transaction(async tx=>{ await tx.$executeRaw(Prisma.sql`INSERT INTO "automation_approvals" ("id","workflow_run_id","step_id","organization_id","requested_by_user_id","status","policy") VALUES (${randomUUID()},${run.id},${step.id},${run.organization_id},${run.initiating_actor_user_id},'PENDING',${stepDef.policy ?? 'HUMAN_APPROVAL'})`); await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET status='WAITING_FOR_APPROVAL',"updated_at"=${now()} WHERE id=${run.id}`); await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_steps" SET status='WAITING_FOR_APPROVAL',"updated_at"=${now()} WHERE id=${step.id}`); await appendEvent(tx,run,"APPROVAL_REQUESTED",{policy:stepDef.policy},step.step_key); await audit(tx,run,"APPROVAL_REQUESTED",{policy:stepDef.policy}); });
    return;
  }
  if (step.step_type === "CUSTOMER_INPUT" && step.step_key === "request_evidence" && !run.state.customerEvidenceId) {
    await db.$transaction(async tx => {
      const fresh = (await tx.$queryRaw<RunRow[]>(Prisma.sql`
        SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE
      `))[0];
      if (!fresh || !["RUNNING", "RETRYING", "WAITING"].includes(fresh.status)) return;
      const requestCreated = await tx.$executeRaw(Prisma.sql`
        INSERT INTO "WorkspaceEvidenceRequest"
          ("id","organizationId","projectId","assessmentId","title","description","requestedType","requestedByUserId","status")
        VALUES
          (${`${run.id}:evidence-request`},${run.organization_id},${run.project_id},${run.assessment_id ?? null},
           'M4 automated assessment evidence','Provide supporting evidence required to validate the automated assessment output.',
           'assessment-evidence',${run.initiating_actor_user_id},'REQUESTED')
        ON CONFLICT ("id") DO NOTHING
      `);
      if (requestCreated === 1) await audit(tx, fresh, "WORKSPACE_EVIDENCE_REQUESTED", { evidenceRequestId: `${run.id}:evidence-request` });
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_runs"
        SET status='WAITING',"next_run_at"=NULL,"updated_at"=${now()}
        WHERE id=${run.id} AND status IN ('RUNNING','RETRYING','WAITING')
      `);
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_steps"
        SET status='WAITING',"updated_at"=${now()}
        WHERE id=${step.id}
      `);
      await appendEvent(tx, fresh, "WORKFLOW_WAITING", { reason: "customer_input" }, step.step_key);
    });
    return;
  }
  const attemptRows = await db.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT COUNT(*) FROM "automation_step_attempts" WHERE "step_id"=${step.id}`); const attemptNo=Number(attemptRows[0]?.count??0n)+1; const maxAttempts=stepDef.retry?.maxAttempts??1;
  await db.$transaction(async tx=>{ await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_steps" SET status='RUNNING',"started_at"=COALESCE("started_at",${now()}),"actor_type"='system',"actor_id"=${run.initiating_actor_user_id},"authorization_decision"='ALLOW',"updated_at"=${now()} WHERE id=${step.id}`); await tx.$executeRaw(Prisma.sql`INSERT INTO "automation_step_attempts" ("id","step_id","attempt_no","status","request_id") VALUES (${randomUUID()},${step.id},${attemptNo},'RUNNING',${run.request_id})`); });
  const started=Date.now();
  try {
    const output = await executeStep(run, step, stepDef);
    if (output.waitingForInput) {
      await db.$transaction(async tx => {
        const fresh = (await tx.$queryRaw<RunRow[]>(Prisma.sql`
          SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE
        `))[0];
        if (!fresh || !["RUNNING", "WAITING", "RETRYING"].includes(fresh.status)) return;
        await tx.$executeRaw(Prisma.sql`
          UPDATE "automation_workflow_runs"
          SET status='WAITING',"next_run_at"=NULL,"updated_at"=${now()}
          WHERE id=${run.id} AND status IN ('RUNNING','WAITING','RETRYING')
        `);
        await tx.$executeRaw(Prisma.sql`
          UPDATE "automation_workflow_steps"
          SET status='WAITING',"updated_at"=${now()}
          WHERE id=${step.id}
        `);
        if (attemptNo) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "automation_step_attempts"
            SET status='WAITING',"completed_at"=${now()},"duration_ms"=${Date.now()-started}
            WHERE "step_id"=${step.id} AND "attempt_no"=${attemptNo}
          `);
        }
        await appendEvent(tx, fresh, "WORKFLOW_WAITING", { reason: step.step_key === "verification" ? "independent_verification_pending" : "customer_input" }, step.step_key);
      });
      return;
    }
    await completeStep(run, step, output, stepDef, started, attemptNo);
  }
  catch(error){ const retryable=Boolean((error as Error & {retryable?:boolean}).retryable)||error instanceof Error&&/timeout|temporar|unavailable|429|503/i.test(error.message); if(retryable&&attemptNo<maxAttempts){const delay=(stepDef.retry?.backoffSeconds??5)*2**(attemptNo-1);const retryAt=new Date(Date.now()+delay*1000);await db.$transaction(async tx=>{await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_steps" SET status='RETRYING',"error_code"='RETRYABLE_FAILURE',"error_message"=${String((error as Error).message).slice(0,1000)},"updated_at"=${now()} WHERE id=${step.id}`);await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET status='RETRYING',"next_run_at"=${retryAt},"updated_at"=${now()} WHERE id=${run.id}`);await tx.$executeRaw(Prisma.sql`UPDATE "automation_step_attempts" SET status='RETRYING',"completed_at"=${now()},"duration_ms"=${Date.now()-started},"error_code"='RETRYABLE_FAILURE',"error_message"=${String((error as Error).message).slice(0,1000)},"retry_at"=${retryAt} WHERE "step_id"=${step.id} AND "attempt_no"=${attemptNo}`);});return;}throw error; }
}

async function completeStep(run: RunRow, step: StepRow, output: Record<string, unknown>, definitionStep: DefinitionStep, started=Date.now(), attemptNo?: number) {
  await db.$transaction(async tx=>{
    const fresh=(await tx.$queryRaw<RunRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE`))[0];
    if (!fresh) throw new Error("workflow run not found");
    if (!["RUNNING", "WAITING", "RETRYING"].includes(fresh.status)) return;
    await persistStepOutcome(tx,fresh,step,output,definitionStep);
    await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_steps" SET status='COMPLETED',output=${json(output)}::jsonb,"completed_at"=${now()},duration_ms=${Date.now()-started},"updated_at"=${now()} WHERE id=${step.id}`);
    if(attemptNo) await tx.$executeRaw(Prisma.sql`UPDATE "automation_step_attempts" SET status='COMPLETED',"completed_at"=${now()},duration_ms=${Date.now()-started} WHERE "step_id"=${step.id} AND "attempt_no"=${attemptNo}`);
    const next=fresh.current_step+1; const definition=await loadDefinition(fresh); const terminal=next>=definition.steps.length;
    await tx.$executeRaw(Prisma.sql`UPDATE "automation_workflow_runs" SET "current_step"=${next},status=${terminal?'COMPLETED':'RUNNING'},result=CASE WHEN ${terminal} THEN ${json(output)}::jsonb ELSE result END,"completed_at"=CASE WHEN ${terminal} THEN ${now()} ELSE "completed_at" END,"next_run_at"=NULL,"updated_at"=${now()} WHERE id=${run.id}`);
    await appendEvent(tx,fresh,"STEP_COMPLETED",{output,attempt:attemptNo??0},step.step_key); if(terminal){await appendEvent(tx,fresh,"WORKFLOW_COMPLETED",{result:output});await audit(tx,fresh,"WORKFLOW_COMPLETED",{step:step.step_key});}
  });
}

async function failRun(run: RunRow, error: unknown) {
  const message = String(error instanceof Error ? error.message : error).slice(0, 1000);
  await db.$transaction(async tx => {
    const rows = await tx.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs" WHERE id=${run.id} FOR UPDATE
    `);
    const fresh = rows[0];
    if (!fresh || !["RUNNING", "WAITING", "RETRYING", "WAITING_FOR_APPROVAL"].includes(fresh.status)) return;
    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET status='FAILED',"error_code"='WORKFLOW_FAILURE',"error_message"=${message},
        "completed_at"=${now()},"next_run_at"=NULL,"updated_at"=${now()}
      WHERE id=${run.id} AND status IN ('RUNNING','WAITING','RETRYING','WAITING_FOR_APPROVAL')
    `);
    if (updated !== 1) return;
    const scheduleId = stateValue(fresh, "scheduleId");
    if (typeof scheduleId === "string") {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_schedules"
        SET status='PAUSED',"last_error"=${message},"failure_count"="failure_count"+1,
          "lease_owner"=NULL,"lease_expires_at"=NULL,"updated_at"=${now()}
        WHERE id=${scheduleId} AND "organization_id"=${fresh.organization_id} AND "active_run_id"=${fresh.id}
      `);
    }
    await appendEvent(tx, fresh, "WORKFLOW_FAILED", { error: message });
    await audit(tx, fresh, "WORKFLOW_FAILED", { error: message });
  });
}

export async function approveAutomation(runId: string, organizationId: string, approvalId: string, actorUserId: string, decision: "APPROVED" | "REJECTED") {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{ id: string; status: string; workflow_run_id: string; step_id: string; requested_by_user_id: string | null }>>(Prisma.sql`
      SELECT id,status,"workflow_run_id","step_id","requested_by_user_id"
      FROM "automation_approvals"
      WHERE id=${approvalId} AND "organization_id"=${organizationId}
      FOR UPDATE
    `);
    const approval = rows[0];
    if (!approval || approval.workflow_run_id !== runId) throw new Error("approval not found");
    if (approval.status !== "PENDING") throw new Error("approval already decided");
    const run = (await tx.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs"
      WHERE id=${runId} AND "organization_id"=${organizationId}
      FOR UPDATE
    `))[0];
    if (!run || run.status !== "WAITING_FOR_APPROVAL") throw new Error("workflow is not awaiting approval");
    assertIndependentApprover(approval.requested_by_user_id ?? run.initiating_actor_user_id, actorUserId);
    const currentSteps = await tx.$queryRaw<Array<{ id: string; step_type: string }>>(Prisma.sql`
      SELECT id,"step_type" FROM "automation_workflow_steps"
      WHERE "workflow_run_id"=${runId} AND ordinal=${run.current_step}
      LIMIT 1
    `);
    if (currentSteps[0]?.id !== approval.step_id || currentSteps[0]?.step_type !== "APPROVAL") {
      throw new Error("approval is not for the current workflow step");
    }

    const approvalUpdate = await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_approvals"
      SET status=${decision},decision=${decision},"approved_by_user_id"=${actorUserId},"decided_at"=${now()}
      WHERE id=${approvalId} AND status='PENDING'
    `);
    if (approvalUpdate !== 1) throw new Error("approval_decision_race");
    const runUpdate = await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET status=CASE WHEN ${decision}='APPROVED' THEN 'RUNNING' ELSE 'FAILED' END,
        "error_code"=CASE WHEN ${decision}='REJECTED' THEN 'APPROVAL_REJECTED' ELSE NULL END,
        "completed_at"=CASE WHEN ${decision}='REJECTED' THEN ${now()} ELSE NULL END,
        "lease_owner"=NULL,"lease_expires_at"=NULL,"next_run_at"=NULL,
        "updated_at"=${now()}
      WHERE id=${runId} AND "organization_id"=${organizationId} AND status='WAITING_FOR_APPROVAL'
    `);
    if (runUpdate !== 1) throw new Error("approval_run_transition_race");
    if (decision === "REJECTED") {
      const stepUpdate = await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_steps"
        SET status='FAILED',"error_code"='APPROVAL_REJECTED',
          "error_message"='Human approval was rejected.',
          "completed_at"=${now()},"updated_at"=${now()}
        WHERE id=${approval.step_id} AND "workflow_run_id"=${runId} AND status='WAITING_FOR_APPROVAL'
      `);
      if (stepUpdate !== 1) throw new Error("approval_step_transition_race");
      const scheduleId = stateValue(run, "scheduleId");
      if (typeof scheduleId === "string") {
        await tx.$executeRaw(Prisma.sql`
          UPDATE "automation_schedules"
          SET status='PAUSED',"active_run_id"=NULL,
            "last_error"='approval_rejected',"failure_count"="failure_count"+1,
            "lease_owner"=NULL,"lease_expires_at"=NULL,"updated_at"=${now()}
          WHERE id=${scheduleId} AND "organization_id"=${organizationId} AND "active_run_id"=${runId}
        `);
      }
    }

    const reportId = stateValue(run, "reportId");
    if (decision === "APPROVED" && typeof reportId === "string") {
      const reports = await tx.$queryRaw<Array<{ id: string; status: WorkspaceReportStatus }>>(Prisma.sql`
        SELECT id,status FROM "WorkspaceReport"
        WHERE id=${reportId} AND "organizationId"=${organizationId}
        FOR UPDATE
      `);
      const report = reports[0];
      if (!report) throw new Error("workflow_report_not_found");
      if (report.status === WorkspaceReportStatus.DRAFT) {
        assertReportTransition(report.status, WorkspaceReportStatus.INTERNAL_REVIEW);
        const reviewUpdate = await tx.$executeRaw(Prisma.sql`
          UPDATE "WorkspaceReport" SET status='INTERNAL_REVIEW',"updatedAt"=${now()}
          WHERE id=${reportId} AND "organizationId"=${organizationId} AND status='DRAFT'
        `);
        if (reviewUpdate !== 1) throw new Error("report_review_race");
      }
      const refreshed = await tx.$queryRaw<Array<{ status: WorkspaceReportStatus }>>(Prisma.sql`
        SELECT status FROM "WorkspaceReport"
        WHERE id=${reportId} AND "organizationId"=${organizationId}
        FOR UPDATE
      `);
      const reportStatus = refreshed[0]?.status;
      if (!reportStatus) throw new Error("workflow_report_not_found");
      assertReportTransition(reportStatus, WorkspaceReportStatus.APPROVED);
      const approvalUpdate = await tx.$executeRaw(Prisma.sql`
        UPDATE "WorkspaceReport" SET status='APPROVED',"updatedAt"=${now()}
        WHERE id=${reportId} AND "organizationId"=${organizationId} AND status='INTERNAL_REVIEW'
      `);
      if (approvalUpdate !== 1) throw new Error("report_approval_race");
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_runs"
        SET state=state || ${json({ reportApprovedByUserId: actorUserId })}::jsonb,"updated_at"=${now()}
        WHERE id=${runId} AND "organization_id"=${organizationId}
      `);
      await audit(tx, run, "REPORT_APPROVED", { reportId, approvalId }, actorUserId);
    }

    await appendEvent(tx, run, decision === "APPROVED" ? "APPROVAL_GRANTED" : "APPROVAL_REJECTED", { approvalId }, undefined, "user", actorUserId);
    await audit(tx, run, decision === "APPROVED" ? "APPROVAL_GRANTED" : "APPROVAL_REJECTED", { approvalId }, actorUserId);
    return (await tx.$queryRaw<RunRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_runs" WHERE id=${runId}`))[0];
  });
}

export async function signalAutomation(runId: string, organizationId: string, actorUserId: string, signal: Record<string, unknown>) {
  const validatedSignal = validateWorkflowSignal(signal);
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs"
      WHERE id=${runId} AND "organization_id"=${organizationId}
      FOR UPDATE
    `);
    const run = rows[0];
    if (!run) throw new Error("workflow run not found");

    if (run.status === "PAUSED" && Object.keys(validatedSignal).length === 0) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_runs"
        SET status='RUNNING',"next_run_at"=NULL,"updated_at"=${now()}
        WHERE id=${runId} AND "organization_id"=${organizationId} AND status='PAUSED'
      `);
    } else {
      if (run.status !== "WAITING" || !validatedSignal.customerEvidenceId) {
        throw new Error("workflow is not waiting for supported customer evidence input");
      }
      const steps = await tx.$queryRaw<Array<{ step_key: string; step_type: string; status: string }>>(Prisma.sql`
        SELECT "step_key","step_type",status FROM "automation_workflow_steps"
        WHERE "workflow_run_id"=${runId} AND ordinal=${run.current_step}
        LIMIT 1
      `);
      if (steps[0]?.step_key !== "request_evidence" || steps[0]?.step_type !== "CUSTOMER_INPUT" || steps[0]?.status !== "WAITING") {
        throw new Error("workflow is not waiting for evidence input");
      }
      const evidence = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM "WorkspaceEvidence"
        WHERE id=${validatedSignal.customerEvidenceId}
          AND "organizationId"=${organizationId}
          AND "projectId"=${run.project_id}
          AND ("assessmentId" IS NULL OR "assessmentId"=${run.assessment_id})
          AND "integrityStatus"='VERIFIED'
          AND visibility IN ('CUSTOMER','CUSTOMER_CONFIDENTIAL')
          AND classification IN ('CUSTOMER','CUSTOMER_CONFIDENTIAL')
        LIMIT 1
      `);
      if (!evidence[0]) throw new Error("evidence is outside the workflow tenant/project");
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_workflow_runs"
        SET state=state || ${json(validatedSignal)}::jsonb,status='RUNNING',"next_run_at"=NULL,"updated_at"=${now()}
        WHERE id=${runId} AND "organization_id"=${organizationId} AND status='WAITING'
      `);
    }

    await appendEvent(tx, run, "WORKFLOW_RESUMED", { signalKeys: Object.keys(validatedSignal) }, undefined, "user", actorUserId);
    await audit(tx, run, "WORKFLOW_RESUMED", { signalKeys: Object.keys(validatedSignal) }, actorUserId);
    return (await tx.$queryRaw<RunRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_runs" WHERE id=${runId}`))[0];
  });
}

export async function cancelAutomation(runId: string, organizationId: string, actorUserId: string) {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT * FROM "automation_workflow_runs"
      WHERE id=${runId} AND "organization_id"=${organizationId}
      FOR UPDATE
    `);
    const run = rows[0];
    if (!run) throw new Error("workflow run not found");
    if (["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(run.status)) return run;
    await tx.$executeRaw(Prisma.sql`
      UPDATE "automation_workflow_runs"
      SET status='CANCELLED',"completed_at"=${now()},"next_run_at"=NULL,"updated_at"=${now()}
      WHERE id=${runId} AND "organization_id"=${organizationId}
    `);
    const scheduleId = stateValue(run, "scheduleId");
    if (typeof scheduleId === "string") {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "automation_schedules"
        SET status='PAUSED',"active_run_id"=NULL,"lease_owner"=NULL,"lease_expires_at"=NULL,
          "last_error"='workflow_cancelled',"updated_at"=${now()}
        WHERE id=${scheduleId} AND "organization_id"=${organizationId} AND "active_run_id"=${runId}
      `);
    }
    await appendEvent(tx, run, "WORKFLOW_CANCELLED", {}, undefined, "user", actorUserId);
    await audit(tx, run, "WORKFLOW_CANCELLED", {}, actorUserId);
    return (await tx.$queryRaw<RunRow[]>(Prisma.sql`SELECT * FROM "automation_workflow_runs" WHERE id=${runId}`))[0];
  });
}
