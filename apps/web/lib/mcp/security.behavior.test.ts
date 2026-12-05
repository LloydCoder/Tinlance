import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  auditCreate: vi.fn(),
  executeRaw: vi.fn(),
  transaction: vi.fn(),
  transactionExecuteRaw: vi.fn(),
  transactionAuditCreate: vi.fn(),
  authorizeAgentPermission: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    auditEvent: { create: mocks.auditCreate },
    $executeRaw: mocks.executeRaw,
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/security-gateway/agent", () => ({
  authorizeAgentPermission: mocks.authorizeAgentPermission,
}));

import { authorizeMcpTool, createApproval, type McpPrincipal } from "@/lib/mcp/policy";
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
  const tool = listMcpTools().find((candidate) => candidate.name === "tinlance.projects.get")!;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRaw.mockResolvedValue([activeAgent()]);
    mocks.auditCreate.mockResolvedValue({});
    mocks.authorizeAgentPermission.mockResolvedValue({ decision: "ALLOW", reasonCode: "AUTHORIZED" });
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) => callback({ $executeRaw: mocks.transactionExecuteRaw, auditEvent: { create: mocks.transactionAuditCreate } }));
  });

  it("denies an agent revoked after its bearer token was issued", async () => {
    mocks.queryRaw.mockResolvedValue([activeAgent({ revokedAt: new Date() })]);

    const result = await authorizeMcpTool({ principal, tool, args: { projectId: "project-a" }, requestId: "req-revoked" });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("agent_identity_invalid");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it("denies an agent whose persisted credential has expired", async () => {
    mocks.queryRaw.mockResolvedValue([activeAgent({ expiresAt: new Date(Date.now() - 1_000) })]);

    const result = await authorizeMcpTool({ principal, tool, args: { projectId: "project-a" }, requestId: "req-expired" });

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
  ])("denies %s using persisted agent identity", async (_scenario, override) => {
    mocks.queryRaw.mockResolvedValue([activeAgent(override)]);

    const result = await authorizeMcpTool({ principal, tool, args: { projectId: "project-a" }, requestId: "req-boundary" });

    expect(result.decision).toBe("DENY");
    expect(result.reason).toBe("agent_identity_invalid");
    expect(mocks.authorizeAgentPermission).not.toHaveBeenCalled();
  });

  it("denies a tool that is not in the persisted agent grant", async () => {
    mocks.queryRaw.mockResolvedValue([activeAgent({ allowedTools: [] })]);

    const result = await authorizeMcpTool({ principal, tool, args: { projectId: "project-a" }, requestId: "req-tool" });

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
      tool,
      args: { projectId: "project-a" },
      requestId: "req-approval",
    });

    expect(approvalId).toMatch(/^mcp_appr_[a-f0-9]{32}$/);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.transactionExecuteRaw).toHaveBeenCalledOnce();
    expect(mocks.transactionAuditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        organizationId: "org-a",
        actorUserId: "user-a",
        action: "MCP_APPROVAL_REQUESTED",
        requestId: "req-approval",
      }),
    }));
    expect(mocks.executeRaw).not.toHaveBeenCalled();
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("reaches the permission authority only after every persisted identity and grant check passes", async () => {
    const result = await authorizeMcpTool({ principal, tool, args: { projectId: "project-a" }, requestId: "req-allow" });

    expect(result.decision).toBe("ALLOW");
    expect(mocks.authorizeAgentPermission).toHaveBeenCalledOnce();
    expect(mocks.authorizeAgentPermission).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-a",
      agentId: "agent-a",
      clientId: "client-a",
      ownerUserId: "user-a",
      permission: "project:read",
    }));
  });
});
