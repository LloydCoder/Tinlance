import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
  },
}));

import {
  getAssessment,
  getProject,
  getReport,
  listFindings,
  listProjects,
  listRemediation,
} from "@/lib/mcp/data";

function expectTenantPredicate(organizationId: string) {
  const query = mocks.queryRaw.mock.calls.at(-1)?.[0] as {
    sql: string;
    values: unknown[];
  };

  expect(query.sql).toContain('"organizationId"');
  expect(query.values).toContain(organizationId);
}

describe("MCP customer data tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRaw.mockResolvedValue([]);
  });

  it("scopes project lookup by the authenticated organization", async () => {
    await expect(getProject("org-a", "project-from-org-b")).resolves.toBeNull();
    expectTenantPredicate("org-a");
  });

  it("scopes assessment lookup by the authenticated organization", async () => {
    await expect(
      getAssessment("org-a", "assessment-from-org-b"),
    ).resolves.toBeNull();
    expectTenantPredicate("org-a");
  });

  it("scopes report lookup by the authenticated organization", async () => {
    await expect(getReport("org-a", "report-from-org-b")).resolves.toBeNull();
    expectTenantPredicate("org-a");
  });

  it("scopes project pagination by the authenticated organization", async () => {
    await listProjects("org-a");
    expectTenantPredicate("org-a");
  });

  it("scopes finding pagination by organization and project", async () => {
    await listFindings("org-a", "project-a");
    expectTenantPredicate("org-a");
    const query = mocks.queryRaw.mock.calls.at(-1)?.[0] as {
      values: unknown[];
    };
    expect(query.values).toContain("project-a");
  });

  it("scopes remediation pagination by organization and project", async () => {
    await listRemediation("org-a", "project-a");
    expectTenantPredicate("org-a");
    const query = mocks.queryRaw.mock.calls.at(-1)?.[0] as {
      values: unknown[];
    };
    expect(query.values).toContain("project-a");
  });

  it("rejects malformed pagination cursors without querying customer data", async () => {
    await expect(
      listProjects("org-a", 25, "not-a-valid-cursor"),
    ).resolves.toMatchObject({
      invalidCursor: true,
      data: [],
    });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });
});
