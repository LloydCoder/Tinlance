import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  memberFindUnique: vi.fn(),
  auditCreate: vi.fn(),
  executeRaw: vi.fn(),
  transaction: vi.fn(),
  transactionExecuteRaw: vi.fn(),
  transactionQueryRaw: vi.fn(),
  transactionAuditCreate: vi.fn(),
  authorizeAgentPermission: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    member: { findUnique: mocks.memberFindUnique },
    auditEvent: { create: mocks.auditCreate },
    $executeRaw: mocks.executeRaw,
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/security-gateway/agent", () => ({
  authorizeAgentPermission: mocks.authorizeAgentPermission,
}));

import {
  authorizeMcpTool,
  consumeApproval,
  createApproval,
  parameterHash,
  type McpPrincipal,
} from "@/lib/mcp/policy";
import { listMcpTools } from "@/lib/mcp/registry";

const principal: McpPrincipal = {
  organizationId: "org-a",
  agentId: "agent-a",
  clientId: "client-a",
  ownerUserId: "user-a",
  environment: "production",
  scopes: ["mcp:read", "projects:read"],
};

function activeAgent(overrides: Record<string, unknown> = {}) {
  return {
    status: "ACTIVE",
    allowedTools: ["projects.get"],
    scopes: ["mcp:read", "projects:read"],
    environment: "production",
    organizationId: "org-a",
    ownerUserId: "user-a",
    clientId: "client-a",
    runtimeEnabled: false,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  };
}

describe("MCP authorization behavior under live agent-state changes", () => {
  const tool = listMcpTools().find(
    (candidate) => candidate.name === "tinlance.projects.get",
  )!;
  const approvalTool = listMcpTools().find(
    (candidate) => candidate.name === "tinlance.assessments.execute",
  )!;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRaw.mockResolvedValue([activeAgent()]);
    mocks.memberFindUnique.mockResolvedValue({
      id: "member-a",
      user: { banned: false, banExpires: null },
    });
    mocks.auditCreate.mockResolvedValue({});
    mocks.authorizeAgentPermission.mockResolvedValue({
      decision: "ALLOW",
      reasonCode: "AUTHORIZED",
    });
    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          $queryRaw: mocks.transactionQueryRaw,
          $executeRaw: mocks.transactionExecuteRaw,
          auditEvent: { create: mocks.transactionAuditCreate },
        }),
    );
    mocks.transactionExecuteRaw.mockResolvedValue(1);
  });

  it.each([
    ["owner removed from organization", null],
    [
      "owner account permanently banned",
      { id: "member-a", user: { banned: true, banExpires: null } },
    ],
    [
      "owner account temporarily banned",
      {
        id: "member-a",
        user: { banned: true, banExpires: new Date(Date.now() + 60_000) },
      },
    ],
  ])("denies agent execution when %s", async (_scenario, membership) => {
    mocks.memberFindUnique.mockResolvedValue(membership);

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-owner-inactive",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("agent_owner_inactive");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it("denies an agent revoked after its bearer token was issued", async () => {
    mocks.queryRaw.mockResolvedValue([activeAgent({ revokedAt: new Date() })]);

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-revoked",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("agent_identity_invalid");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it("denies an agent whose persisted credential has expired", async () => {
    mocks.queryRaw.mockResolvedValue([
      activeAgent({ expiresAt: new Date(Date.now() - 1_000) }),
    ]);

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-expired",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("agent_identity_invalid");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it.each([
    ["tenant substitution", { organizationId: "org-b" }],
    ["owner substitution", { ownerUserId: "user-b" }],
    ["client substitution", { clientId: "client-b" }],
    ["environment substitution", { environment: "development" }],
    ["inactive agent", { status: "SUSPENDED" }],
  ])(
    "denies %s using persisted agent identity",
    async (_scenario, override) => {
      mocks.queryRaw.mockResolvedValue([activeAgent(override)]);

      const result = await authorizeMcpTool({
        principal,
        tool,
        args: { projectId: "project-a" },
        requestId: "req-boundary",
      });

      expect(result.decision).toBe("DENY");
      expect(result.reason).toBe("agent_identity_invalid");
      expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
    },
  );

  it("does not treat a whitespace-only approval ID as an approval", async () => {
    await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a", approvalId: "   " },
      requestId: "req-empty-approval",
    });

    expect(mocks.authorizeAgentPermission).toHaveBeenCalledWith(
      expect.objectContaining({ approvalPresent: false }),
    );
  });

  it("requires consumption of an exact approval even when the policy gateway allows the action", async () => {
    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a", approvalId: "mcp_appr_valid" },
      requestId: "req-approved-action",
    });

    expect(result).toMatchObject({
      decision: "REQUIRE_APPROVAL",
      reason: "approval_consumption_required",
    });
    expect(mocks.authorizeAgentPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalPresent: false,
        dataClassification: tool.dataClassification,
      }),
    );
  });

  it("denies a tool that is not in the persisted agent grant", async () => {
    mocks.queryRaw.mockResolvedValue([activeAgent({ allowedTools: [] })]);

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-tool",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("tool_not_granted");
  });

  it("denies a token whose asserted scopes do not cover the tool grant", async () => {
    const result = await authorizeMcpTool({
      principal: { ...principal, scopes: ["mcp:read"] },
      tool,
      args: { projectId: "project-a" },
      requestId: "req-scope",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("scope_denied");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it("commits approval creation and its audit event in one database transaction", async () => {
    const approvalId = await createApproval({
      principal,
      tool: approvalTool,
      args: {
        projectId: "project-a",
        assessmentId: "assessment-a",
        idempotencyKey: "mcp-idempotency-123",
      },
      requestId: "req-approval",
    });

    expect(approvalId).toMatch(/^mcp_appr_[a-f0-9]{32}$/);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.transactionExecuteRaw).toHaveBeenCalledOnce();
    expect(mocks.transactionAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-a",
          actorUserId: "user-a",
          action: "MCP_APPROVAL_REQUESTED",
          requestId: "req-approval",
        }),
      }),
    );
    expect(mocks.executeRaw).not.toHaveBeenCalled();
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("consumes an independently approved action exactly once and audits in the same transaction", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);

    const result = await consumeApproval({
      principal,
      tool: approvalTool,
      args,
      approvalId: "approval-a",
      requestId: "req-consume",
    });

    expect(result.id).toBe("approval-a");
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.transactionExecuteRaw).toHaveBeenCalledOnce();
    expect(mocks.transactionAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "MCP_APPROVAL_CONSUMED",
          resourceId: "approval-a",
          requestId: "req-consume",
        }),
      }),
    );
  });

  it("rejects an approval whose original requester no longer owns the agent", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: "former-owner",
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-owner-change",
      }),
    ).rejects.toThrow("approval_binding_mismatch");
    expect(mocks.transactionExecuteRaw).not.toHaveBeenCalled();
  });

  it("rejects an approved status without an approver identity", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: null,
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-missing-approver",
      }),
    ).rejects.toThrow("approval_not_independently_approved");
    expect(mocks.transactionExecuteRaw).not.toHaveBeenCalled();
  });

  it("rejects self-approved actions without consuming the approval", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: principal.ownerUserId,
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-self",
      }),
    ).rejects.toThrow("approval_self_approval_forbidden");
    expect(mocks.transactionExecuteRaw).not.toHaveBeenCalled();
    expect(mocks.transactionAuditCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", { expiresAt: new Date(Date.now() - 1_000) }],
    ["already consumed", { consumedAt: new Date() }],
    ["not approved", { status: "PENDING" }],
  ])("rejects %s approval state", async (_scenario, override) => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
        ...override,
      },
    ]);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-invalid",
      }),
    ).rejects.toThrow("approval_invalid");
    expect(mocks.transactionExecuteRaw).not.toHaveBeenCalled();
  });

  it.each([
    [
      "changed parameters",
      { parameterHash: "0".repeat(64) },
      {
        projectId: "project-a",
        assessmentId: "assessment-a",
        idempotencyKey: "mcp-idempotency-123",
      },
    ],
    [
      "changed resource",
      { resourceId: "project-b" },
      {
        projectId: "project-a",
        assessmentId: "assessment-a",
        idempotencyKey: "mcp-idempotency-123",
      },
    ],
    [
      "changed requester",
      { requestedByUserId: "user-b" },
      {
        projectId: "project-a",
        assessmentId: "assessment-a",
        idempotencyKey: "mcp-idempotency-123",
      },
    ],
  ])("rejects approval reuse with %s", async (_scenario, override, args) => {
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
        ...override,
      },
    ]);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-mismatch",
      }),
    ).rejects.toThrow("approval_binding_mismatch");
    expect(mocks.transactionExecuteRaw).not.toHaveBeenCalled();
  });

  it("rejects a concurrent approval replay when the conditional consume update affects no row", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);
    mocks.transactionExecuteRaw.mockResolvedValue(0);

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-replay",
      }),
    ).rejects.toThrow("approval_replay");
    expect(mocks.transactionAuditCreate).not.toHaveBeenCalled();
  });

  it("rolls back the approval transaction if the consumption audit write fails", async () => {
    const args = {
      projectId: "project-a",
      assessmentId: "assessment-a",
      idempotencyKey: "mcp-idempotency-123",
    };
    mocks.transactionQueryRaw.mockResolvedValue([
      {
        id: "approval-a",
        requestedByUserId: principal.ownerUserId,
        approvedByUserId: "reviewer-b",
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
        parameterHash: parameterHash(args),
        agentId: principal.agentId,
        organizationId: principal.organizationId,
        toolId: approvalTool.toolId,
        toolVersion: approvalTool.version,
        resourceId: "project-a",
      },
    ]);
    mocks.transactionAuditCreate.mockRejectedValue(
      new Error("audit unavailable"),
    );

    await expect(
      consumeApproval({
        principal,
        tool: approvalTool,
        args,
        approvalId: "approval-a",
        requestId: "req-audit-failure",
      }),
    ).rejects.toThrow("audit unavailable");
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.transactionExecuteRaw).toHaveBeenCalledOnce();
  });

  it("reaches the permission authority only after every persisted identity and grant check passes", async () => {
    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-allow",
    });

    expect(result.decision).toBe("ALLOW");
    expect(mocks.authorizeAgentPermission).toHaveBeenCalledOnce();
    expect(mocks.authorizeAgentPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-a",
        agentId: "agent-a",
        clientId: "client-a",
        ownerUserId: "user-a",
        permission: "project:read",
        dataClassification: "CUSTOMER_CONFIDENTIAL",
      }),
    );
  });

  it("forces server-side approval consumption when a high-risk approval ID is supplied", async () => {
    mocks.authorizeAgentPermission.mockResolvedValue({
      decision: "ALLOW",
      policyId: "policy-a",
      policyVersion: "1",
      reasonCode: "POLICY_ALLOWED",
      risk: { score: 70, level: "HIGH" },
      approvalRequired: false,
      stepUpRequired: false,
    });

    const highRiskTool = {
      ...tool,
      riskLevel: "HIGH_IMPACT" as const,
      approvalRequired: false,
    };
    const result = await authorizeMcpTool({
      principal,
      tool: highRiskTool,
      args: { projectId: "project-a", approvalId: "approval-a" },
      requestId: "req-approval-consumption",
    });

    expect(result.decision).toBe("REQUIRE_APPROVAL");
    expect(result.reason).toBe("approval_consumption_required");
  });

  it("requires human approval when persisted M7 policy requires it", async () => {
    mocks.authorizeAgentPermission.mockResolvedValue({
      decision: "REQUIRE_APPROVAL",
      policyId: "policy-a",
      policyVersion: "1",
      reasonCode: "HIGH_RISK_APPROVAL_REQUIRED",
      risk: { score: 70, level: "HIGH" },
      approvalRequired: true,
      stepUpRequired: false,
    });

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-policy-approval",
    });

    expect(result.decision).toBe("REQUIRE_APPROVAL");
    expect(result.reason).toBe("high_risk_approval_required");
  });

  it("fails closed when persisted M7 policy requires human step-up", async () => {
    mocks.authorizeAgentPermission.mockResolvedValue({
      decision: "REQUIRE_STEP_UP",
      policyId: "policy-a",
      policyVersion: "1",
      reasonCode: "STEP_UP_REQUIRED",
      risk: { score: 80, level: "HIGH" },
      approvalRequired: false,
      stepUpRequired: true,
    });

    const result = await authorizeMcpTool({
      principal,
      tool,
      args: { projectId: "project-a" },
      requestId: "req-policy-step-up",
    });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("step_up_required");
  });
});
