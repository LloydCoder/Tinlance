import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_CLOCK_SKEW_SECONDS = 300;

export function createChatwootIdentityHash(
  identifier: string,
  secret: string,
): string {
  return createHmac("sha256", secret).update(identifier).digest("hex");
}

export function verifyChatwootWebhookSignature(input: {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  now?: number;
}): boolean {
  const { rawBody, timestamp, signature, secret, now = Date.now() } = input;

  if (
    !timestamp ||
    !/^\d{10}$/.test(timestamp) ||
    !signature?.startsWith("sha256=")
  ) {
    return false;
  }

  const timestampSeconds = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampSeconds) ||
    Math.abs(Math.floor(now / 1000) - timestampSeconds) >
      MAX_CLOCK_SKEW_SECONDS
  ) {
    return false;
  }

  const suppliedHex = signature.slice("sha256=".length);
  if (!/^[a-f0-9]{64}$/i.test(suppliedHex)) return false;

  const expected = createHmac("sha256", secret)
    .update(timestamp + "." + rawBody)
    .digest();
  const supplied = Buffer.from(suppliedHex, "hex");

  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

export function isChatwootContactSender(
  sender:
    | { type?: string; contact_type?: string | null }
    | null
    | undefined,
): boolean {
  return (
    sender?.type === "contact" ||
    (sender?.type === undefined &&
      (sender?.contact_type === "contact" || sender?.contact_type === "lead"))
  );
}

export function requestsHumanHandoff(message: string): boolean {
  return /\b(human|real person|real agent|someone|speak (?:to|with) (?:(?:a|an) )?(?:person|human|agent)|talk (?:to|with) (?:(?:a|an) )?(?:person|human|agent)|sales representative|team member|founder)\b/i.test(
    message,
  );
}
