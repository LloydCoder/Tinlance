import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createChatwootIdentityHash,
  isChatwootContactSender,
  requestsHumanHandoff,
  verifyChatwootWebhookSignature,
} from "./chatwoot";

describe("Chatwoot security helpers", () => {
  it("recognizes Chatwoot Contact webhook senders and excludes users", () => {
    expect(isChatwootContactSender({ contact_type: "contact" })).toBe(true);
    expect(isChatwootContactSender({ contact_type: "lead" })).toBe(true);
    expect(isChatwootContactSender({ type: "contact" })).toBe(true);
    expect(isChatwootContactSender({ type: "user" })).toBe(false);
    expect(isChatwootContactSender({ contact_type: null })).toBe(false);
    expect(isChatwootContactSender({ contact_type: "agent" })).toBe(false);
    expect(isChatwootContactSender(null)).toBe(false);
    expect(isChatwootContactSender(undefined)).toBe(false);
  });

  it("creates a deterministic SHA-256 identity hash", () => {
    expect(createChatwootIdentityHash("user-123", "identity-secret")).toBe(
      createHmac("sha256", "identity-secret")
        .update("user-123")
        .digest("hex"),
    );
  });

  it("accepts a valid timestamp-bound webhook signature", () => {
    const timestamp = "1796371200";
    const rawBody = '{"event":"message_created"}';
    const secret = "webhook-secret";
    const signature =
      "sha256=" +
      createHmac("sha256", secret)
        .update(timestamp + "." + rawBody)
        .digest("hex");

    expect(
      verifyChatwootWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret,
        now: Number(timestamp) * 1000,
      }),
    ).toBe(true);
  });

  it("rejects a tampered body", () => {
    const timestamp = "1796371200";
    const secret = "webhook-secret";
    const signature =
      "sha256=" +
      createHmac("sha256", secret)
        .update(timestamp + ".original")
        .digest("hex");

    expect(
      verifyChatwootWebhookSignature({
        rawBody: "tampered",
        timestamp,
        signature,
        secret,
        now: Number(timestamp) * 1000,
      }),
    ).toBe(false);
  });

  it("rejects stale and malformed webhook timestamps", () => {
    expect(
      verifyChatwootWebhookSignature({
        rawBody: "{}",
        timestamp: "1796370000",
        signature: "sha256=" + "a".repeat(64),
        secret: "secret",
        now: 1796371200 * 1000,
      }),
    ).toBe(false);

    expect(
      verifyChatwootWebhookSignature({
        rawBody: "{}",
        timestamp: "not-a-time",
        signature: "sha256=" + "a".repeat(64),
        secret: "secret",
        now: 1796371200 * 1000,
      }),
    ).toBe(false);
  });

  it("detects explicit requests for human support", () => {
    expect(
      requestsHumanHandoff("Please let me speak to a real person."),
    ).toBe(true);
    expect(
      requestsHumanHandoff("Please let me talk to an agent."),
    ).toBe(true);
    expect(requestsHumanHandoff("What does Tinlance do?")).toBe(false);
  });
});
