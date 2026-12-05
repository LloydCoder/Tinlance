import { describe, expect, it } from "vitest";
import { listMcpTools } from "@/lib/mcp/registry";

const tools = listMcpTools();

describe("MCP tool registry security invariants", () => {
  it("keeps every customer tool organization-scoped and explicitly permissioned", () => {
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.every((tool) => tool.tenantScope === "ORGANIZATION")).toBe(
      true,
    );
    expect(tools.every((tool) => tool.requiredScopes.length > 0)).toBe(true);
    expect(tools.every((tool) => tool.requiredPermissions.length > 0)).toBe(
      true,
    );
  });

  it("bounds tool execution and requires idempotency for every registered operation", () => {
    expect(
      tools.every((tool) => tool.timeoutMs > 0 && tool.timeoutMs <= 10_000),
    ).toBe(true);
    expect(tools.every((tool) => tool.idempotent)).toBe(true);
  });

  it("requires human approval for assessment execution", () => {
    const execute = tools.find(
      (tool) => tool.name === "tinlance.assessments.execute",
    );
    expect(execute).toBeDefined();
    expect(execute?.approvalRequired).toBe(true);
    expect(execute?.requiredScopes).toEqual(
      expect.arrayContaining(["mcp:write", "assessments:execute"]),
    );
  });

  it("exposes no unrestricted network, shell, database or permission-management capability", () => {
    const forbidden = tools.filter((tool) =>
      /(^|[._-])(shell|exec|http|fetch|sql|database|delete|permission|credential)([._-]|$)/i.test(
        `${tool.toolId} ${tool.name} ${tool.description}`,
      ),
    );
    expect(forbidden).toHaveLength(0);
  });
});
