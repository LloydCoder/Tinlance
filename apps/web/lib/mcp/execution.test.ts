import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startAutomation: vi.fn(),
  findFirst: vi.fn(),
  retrieveKnowledge: vi.fn(),
}));

vi.mock("@/lib/automation/engine", () => ({
  startAutomation: mocks.startAutomation,
}));
vi.mock("@/lib/db", () => ({
  db: { workspaceAssessment: { findFirst: mocks.findFirst } },
}));
vi.mock("@/lib/mcp/data", () => ({
  getAssessment: vi.fn(),
  getProject: vi.fn(),
  getReport: vi.fn(),
  listFindings: vi.fn(),
  listProjects: vi.fn(),
  listRemediation: vi.fn(),
}));
vi.mock("@/lib/knowledge", () => ({
  retrieveKnowledge: mocks.retrieveKnowledge,
}));

import { executeMcpTool } from "@/lib/mcp/execution";
import { listMcpTools } from "@/lib/mcp/registry";
import type { McpPrincipal } from "@/lib/mcp/policy";

const principal: McpPrincipal = {
  organizationId: "org-a",
  agentId: "agent-a",
  clientId: "client-a",
  ownerUserId: "user-a",
  environment: "production",
  scopes: ["mcp:read", "mcp:write", "assessments:execute", "knowledge:read"],
};

describe("MCP assessment execution delegation", () => {
  const tool = listMcpTools().find(
    (candidate) => candidate.name === "tinlance.assessments.execute",
  )!;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findFirst.mockResolvedValue({
      id: "workspace-assessment-a",
      projectId: "project-a",
      assessmentId: "assessment-a",
      type: "FDE",
      status: "PLANNED",
    });
    mocks.startAutomation.mockResolvedValue({ id: "run-a", status: "RUNNING" });
  });

  it("dispatches knowledge search through the governed M10 retrieval service", async () => {
    const knowledgeTool = listMcpTools().find(
      (candidate) => candidate.name === "tinlance.knowledge.search",
    )!;
    mocks.retrieveKnowledge.mockResolvedValue({
      results: [{ documentId: "doc-a", title: "Approved runbook" }],
    });

    const result = await executeMcpTool({
      principal,
      tool: knowledgeTool,
      args: {
        query: "approved deployment runbook",
        collectionId: "collection-a",
        projectId: "project-a",
        assessmentId: "assessment-a",
        limit: 7,
      },
      requestId: "request-knowledge",
    });

    expect(result).toEqual({
      results: [{ documentId: "doc-a", title: "Approved runbook" }],
    });
    expect(mocks.retrieveKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        principalId: "agent-a",
        principalType: "AI_AGENT",
        organizationId: "org-a",
        agentId: "agent-a",
        requestId: "request-knowledge",
        query: "approved deployment runbook",
        collectionId: "collection-a",
        projectId: "project-a",
        assessmentId: "assessment-a",
        maxResults: 7,
      }),
    );
    expect(mocks.startAutomation).not.toHaveBeenCalled();
  });

  it("dispatches through the canonical seeded FDE technical-assessment playbook", async () => {
    const result = await executeMcpTool({
      principal,
      tool,
      args: {
        projectId: "project-a",
        assessmentId: "workspace-assessment-a",
        idempotencyKey: "mcp-idempotency-123",
      },
      requestId: "request-a",
    });

    expect(result).toEqual({
      workflowRunId: "run-a",
      status: "RUNNING",
      assessmentId: "workspace-assessment-a",
    });
    expect(mocks.startAutomation).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-a",
        projectId: "project-a",
        assessmentId: "assessment-a",
        playbookSlug: "fde-technical-assessment",
        actorUserId: "user-a",
        triggerType: "MCP",
        idempotencyKey: "m9-agent:agent-a:mcp-idempotency-123",
        requestId: "request-a",
      }),
    );
  });

  it("does not dispatch when the assessment is outside the authenticated tenant/project", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(
      executeMcpTool({
        principal,
        tool,
        args: {
          projectId: "project-b",
          assessmentId: "assessment-b",
          idempotencyKey: "mcp-idempotency-456",
        },
        requestId: "request-b",
      }),
    ).rejects.toThrow("assessment_not_found");

    expect(mocks.startAutomation).not.toHaveBeenCalled();
  });

  it("does not re-run a completed assessment", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "workspace-assessment-a",
      projectId: "project-a",
      assessmentId: "assessment-a",
      type: "FDE",
      status: "COMPLETED",
    });

    await expect(
      executeMcpTool({
        principal,
        tool,
        args: {
          projectId: "project-a",
          assessmentId: "workspace-assessment-a",
          idempotencyKey: "mcp-idempotency-789",
        },
        requestId: "request-c",
      }),
    ).rejects.toThrow("assessment_already_completed");

    expect(mocks.startAutomation).not.toHaveBeenCalled();
  });
});
