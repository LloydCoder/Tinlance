import { describe, expect, it, vi } from "vitest";
import { enforcePublicRateLimit } from "@/lib/security/rate-limit";
import { handleMcp } from "@/lib/mcp/server";

vi.mock("@/lib/security/rate-limit", () => ({
  enforcePublicRateLimit: vi.fn(async () => ({
    allowed: true,
    remaining: 599,
    retryAfter: 60,
    limit: 600,
  })),
}));

describe("MCP gateway transport boundary", () => {
  it("rejects non-POST transport methods", async () => {
    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", { method: "GET" }),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("applies a hashed client-IP limit before bearer verification and body parsing", async () => {
    vi.mocked(enforcePublicRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfter: 45,
      limit: 600,
    });

    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.45" },
      }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("45");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(enforcePublicRateLimit).toHaveBeenCalledWith(
      expect.stringMatching(/^mcp:preauth:[a-f0-9]{32}$/),
      "mcp",
    );
  });

  it("requires bearer authentication before dispatch", async () => {
    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "MCP-Protocol-Version": "2026-07-28",
          "Mcp-Method": "tools/list",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects oversized streamed bodies when content-length is absent", async () => {
    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: new Uint8Array(512 * 1024 + 1),
      }),
    );

    expect(response.status).toBe(413);
  });

  it("rejects oversized bodies even when content-length understates the payload", async () => {
    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "1" },
        body: new Uint8Array(512 * 1024 + 1),
      }),
    );

    expect(response.status).toBe(413);
  });

  it("rejects oversized requests before authentication or tool dispatch", async () => {
    const response = await handleMcp(
      new Request("https://tinlance.test/mcp", {
        method: "POST",
        headers: { "content-length": String(512 * 1024 + 1) },
      }),
    );
    expect(response.status).toBe(413);
  });
});
