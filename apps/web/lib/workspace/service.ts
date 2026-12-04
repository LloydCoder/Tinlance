import { randomUUID } from "node:crypto";
import { ProjectWorkspaceStatus, WorkspaceFindingStatus, WorkspaceRemediationStatus, WorkspaceReportStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { assertFindingCanEnterVerification, assertFindingTransition, assertProjectTransition, assertRemediationTransition, assertReportTransition } from "@/lib/workspace/workflow";

export async function ensureProjectWorkspaceState(projectId: string, organizationId: string) {
  const project = await db.project.findFirst({ where: { id: projectId, organizationId }, select: { id: true, status: true, dueAt: true, engagementId: true } });
  if (!project) return null;
  const existing = await db.projectWorkspaceState.findUnique({ where: { projectId }, select: { id: true, organizationId: true } });
  if (existing && existing.organizationId !== organizationId) return null;
  const initial = project.status === "active" ? ProjectWorkspaceStatus.ACTIVE : ProjectWorkspaceStatus.DRAFT;
  await db.$executeRaw`
    INSERT INTO "ProjectWorkspaceState" ("id","projectId","organizationId","status","priority","targetDate","createdAt","updatedAt")
    VALUES (${randomUUID()},${projectId},${organizationId},CAST(${initial} AS "ProjectWorkspaceStatus"),'normal',${project.dueAt},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    ON CONFLICT ("projectId") DO NOTHING
  `;
  const state = await db.projectWorkspaceState.findUnique({ where: { projectId } });
  if (!state || state.organizationId !== organizationId) return null;
  return state;
}

export async function transitionProject(input: { projectId: string; organizationId: string; actorUserId: string; to: ProjectWorkspaceStatus; requestId: string }) {
  const state = await db.projectWorkspaceState.findFirst({ where: { projectId: input.projectId, organizationId: input.organizationId } });
  if (!state) throw new Error("workspace_state_not_found");
  assertProjectTransition(state.status, input.to);
  return db.$transaction(async (tx) => {
    const result = await tx.projectWorkspaceState.updateMany({ where: { id: state.id, organizationId: input.organizationId, status: state.status }, data: { status: input.to, completedAt: input.to === "COMPLETED" ? new Date() : state.completedAt } });
    if (result.count !== 1) throw new Error("project_transition_race");
    await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "PROJECT_STATE_CHANGED", resourceType: "project", resourceId: input.projectId, requestId: input.requestId, metadata: { from: state.status, to: input.to } } });
    return { status: input.to, updated: true };
  });
}

export async function transitionFinding(input: { findingId: string; organizationId: string; actorUserId: string; to: WorkspaceFindingStatus; requestId: string }) {
  const finding = await db.workspaceFinding.findFirst({ where: { id: input.findingId, organizationId: input.organizationId }, select: { id: true, status: true, projectId: true } });
  if (!finding) throw new Error("finding_not_found");
  assertFindingTransition(finding.status, input.to);
  return db.$transaction(async (tx) => {
    const result = await tx.workspaceFinding.updateMany({ where: { id: finding.id, organizationId: input.organizationId, status: finding.status }, data: { status: input.to, visibility: ["CUSTOMER_VISIBLE", "OPEN", "ACKNOWLEDGED", "IN_PROGRESS", "REMEDIATED", "VERIFICATION_PENDING", "CLOSED"].includes(input.to) ? "CUSTOMER" : undefined } });
    if (result.count !== 1) throw new Error("finding_transition_race");
    await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "FINDING_STATUS_CHANGED", resourceType: "workspace_finding", resourceId: finding.id, requestId: input.requestId, metadata: { from: finding.status, to: input.to } } });
    return { status: input.to };
  });
}

export async function transitionRemediation(input: { remediationId: string; organizationId: string; actorUserId: string; to: WorkspaceRemediationStatus; requestId: string }) {
  const remediation = await db.workspaceRemediation.findFirst({ where: { id: input.remediationId, organizationId: input.organizationId }, select: { id: true, status: true, projectId: true, findingId: true } });
  if (!remediation) throw new Error("remediation_not_found");
  assertRemediationTransition(remediation.status, input.to);
  return db.$transaction(async (tx) => {
    if (input.to === "READY_FOR_VERIFICATION") {
      const finding = await tx.workspaceFinding.findFirst({ where: { id: remediation.findingId, organizationId: input.organizationId }, select: { status: true } });
      if (!finding) throw new Error("finding_not_found");
      assertFindingCanEnterVerification(finding.status);
      if (finding.status !== "VERIFICATION_PENDING") {
        const findingUpdate = await tx.workspaceFinding.updateMany({
          where: { id: remediation.findingId, organizationId: input.organizationId, status: finding.status },
          data: { status: "VERIFICATION_PENDING", visibility: "CUSTOMER" },
        });
        if (findingUpdate.count !== 1) throw new Error("finding_transition_race");
      }
    }

    const result = await tx.workspaceRemediation.updateMany({
      where: { id: remediation.id, organizationId: input.organizationId, status: remediation.status },
      data: { status: input.to, completedAt: input.to === "CLOSED" ? new Date() : undefined },
    });
    if (result.count !== 1) throw new Error("remediation_transition_race");

    await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "REMEDIATION_STATUS_CHANGED", resourceType: "workspace_remediation", resourceId: remediation.id, requestId: input.requestId, metadata: { from: remediation.status, to: input.to } } });
    return { status: input.to };
  });
}

export async function transitionReport(input: { reportId: string; organizationId: string; actorUserId: string; to: WorkspaceReportStatus; requestId: string }) {
  const report = await db.workspaceReport.findFirst({ where: { id: input.reportId, organizationId: input.organizationId }, select: { id: true, status: true, currentVersion: true } });
  if (!report) throw new Error("report_not_found");
  assertReportTransition(report.status, input.to);
  return db.$transaction(async (tx) => {
    const result = await tx.workspaceReport.updateMany({ where: { id: report.id, organizationId: input.organizationId, status: report.status }, data: { status: input.to, publishedAt: input.to === "PUBLISHED" ? new Date() : undefined, publishedByUserId: input.to === "PUBLISHED" ? input.actorUserId : undefined } });
    if (result.count !== 1) throw new Error("report_transition_race");
    await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: input.to === "PUBLISHED" ? "REPORT_PUBLISHED" : "REPORT_STATUS_CHANGED", resourceType: "workspace_report", resourceId: report.id, requestId: input.requestId, metadata: { from: report.status, to: input.to, version: report.currentVersion } } });
    return { status: input.to, version: report.currentVersion };
  });
}
