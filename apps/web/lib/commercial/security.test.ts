import { describe, expect, it } from "vitest";
import { isProposalRecipient } from "./security";

describe("proposal recipient binding", () => {
  it("normalizes case and surrounding whitespace", () => {
    expect(isProposalRecipient("buyer@example.com", " Buyer@Example.com ")).toBe(true);
  });

  it("rejects an email other than the proposal recipient", () => {
    expect(isProposalRecipient("buyer@example.com", "attacker@example.com")).toBe(false);
  });
});
