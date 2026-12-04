import { NextResponse } from "next/server";
import { z } from "zod";
import { answerSalesQuestion } from "@/lib/sales-assistant";
import { db } from "@/lib/db";
import {
  isChatwootContactSender,
  requestsHumanHandoff,
  verifyChatwootWebhookSignature,
} from "@/lib/chatwoot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const MAX_BODY_BYTES = 32_768;
const MODEL_TIMEOUT_MS = 1_500;
const CHATWOOT_API_TIMEOUT_MS = 1_800;

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

const webhookSchema = z.object({
  event: z.string(),
  id: z.union([z.string(), z.number()]).optional(),
  content: z.string().max(4_000).nullable().optional(),
  message_type: z.union([z.string(), z.number()]).optional(),
  private: z.boolean().optional(),
  sender: z
    .object({
      type: z.string().optional(),
      contact_type: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  account: z.object({ id: z.union([z.string(), z.number()]) }).optional(),
  inbox: z.object({ id: z.union([z.string(), z.number()]) }).optional(),
  conversation: z
    .object({
      id: z.union([z.string(), z.number()]),
      status: z.string().optional(),
    })
    .optional(),
});

function safeBaseUrl(value: string | undefined): URL | null {
  if (!value) return null;

  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

async function chatwootRequest(
  url: URL,
  token: string,
  path: string,
  method: "POST" | "PATCH",
  body: Record<string, unknown>,
) {
  const response = await fetch(new URL(path, url), {
    method,
    redirect: "error",
    headers: {
      "content-type": "application/json",
      api_access_token: token,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CHATWOOT_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("Chatwoot API returned " + response.status);
  }
}

async function processAgentMessage(input: {
  content: string;
  conversationId: string;
  accountId: string;
  baseUrl: URL;
  token: string;
  humanAgentId?: string;
}) {
  const {
    content,
    conversationId,
    accountId,
    baseUrl,
    token,
    humanAgentId,
  } = input;
  const prefix =
    "api/v1/accounts/" +
    encodeURIComponent(accountId) +
    "/conversations/" +
    encodeURIComponent(conversationId);
  const messagesPath = prefix + "/messages";

  const handoff = async () =>
    chatwootRequest(baseUrl, token, prefix, "PATCH", {
      status: "open",
      ...(humanAgentId ? { assignee_id: Number(humanAgentId) } : {}),
    });

  if (requestsHumanHandoff(content)) {
    await handoff();
    return;
  }

  const answer = await answerSalesQuestion(
    { message: content, history: [] },
    { modelTimeoutMs: MODEL_TIMEOUT_MS },
  );

  if (
    answer.confidence === "UNKNOWN" ||
    answer.intent === "PRIVATE_DATA_REQUEST"
  ) {
    await handoff();
    return;
  }

  const sourceList = answer.citations
    .slice(0, 3)
    .map((citation) => citation.title)
    .join("; ");
  const sourceContext = sourceList ? "\n\nPublic sources: " + sourceList : "";
  const nextStep =
    answer.nextStep && answer.assessmentUrl
      ? "\n\nNext step: " + answer.nextStep + "\n" + answer.assessmentUrl
      : "";
  const contentWithSources = answer.answer + sourceContext + nextStep;

  await chatwootRequest(baseUrl, token, messagesPath, "POST", {
    content: contentWithSources.slice(0, 6_000),
    message_type: "outgoing",
    private: false,
  });
}

export async function POST(request: Request) {
  const secret = process.env.CHATWOOT_AGENT_BOT_SECRET;
  const token = process.env.CHATWOOT_AGENT_BOT_TOKEN;
  const accountId = process.env.CHATWOOT_ACCOUNT_ID;
  const humanAgentId = process.env.CHATWOOT_HUMAN_AGENT_ID?.trim();
  const baseUrl = safeBaseUrl(process.env.CHATWOOT_BASE_URL);

  if (
    !secret ||
    secret.length < 32 ||
    !token ||
    !accountId ||
    !/^\d+$/.test(accountId) ||
    (humanAgentId && !/^\d+$/.test(humanAgentId)) ||
    !baseUrl
  ) {
    return NextResponse.json(
      { error: "chatwoot_agent_not_configured" },
      { status: 503 },
    );
  }

  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength &&
    /^\d+$/.test(declaredLength) &&
    Number(declaredLength) > MAX_BODY_BYTES
  ) {
    return NextResponse.json(
      { error: "payload_too_large" },
      { status: 413 },
    );
  }

  let rawBody: string | null;
  try {
    rawBody = await readBoundedBody(request, MAX_BODY_BYTES);
  } catch {
    return NextResponse.json(
      { error: "invalid_body_encoding" },
      { status: 400 },
    );
  }

  if (rawBody === null) {
    return NextResponse.json(
      { error: "payload_too_large" },
      { status: 413 },
    );
  }

  if (
    !verifyChatwootWebhookSignature({
      rawBody,
      timestamp: request.headers.get("x-chatwoot-timestamp"),
      signature: request.headers.get("x-chatwoot-signature"),
      secret,
    })
  ) {
    return NextResponse.json(
      { error: "invalid_webhook_signature" },
      { status: 401 },
    );
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = webhookSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const event = parsed.data;
  if (event.event !== "message_created" || !event.conversation || !event.id) {
    return NextResponse.json(
      { accepted: true, ignored: true },
      { status: 200 },
    );
  }

  if (String(event.account?.id ?? "") !== accountId) {
    return NextResponse.json({ error: "account_mismatch" }, { status: 403 });
  }

  const configuredInboxId = process.env.CHATWOOT_INBOX_ID;
  if (
    configuredInboxId &&
    String(event.inbox?.id ?? "") !== configuredInboxId
  ) {
    return NextResponse.json(
      { accepted: true, ignored: true },
      { status: 200 },
    );
  }

  const isIncoming =
    event.message_type === "incoming" || event.message_type === 0;
  if (
    !isIncoming ||
    event.private ||
    !isChatwootContactSender(event.sender) ||
    event.conversation.status !== "pending" ||
    !event.content?.trim()
  ) {
    return NextResponse.json(
      { accepted: true, ignored: true },
      { status: 200 },
    );
  }

  const messageId = String(event.id);
  const rawDeliveryId = request.headers.get("x-chatwoot-delivery") ?? "";
  const deliveryId = /^[A-Za-z0-9-]{1,128}$/.test(rawDeliveryId)
    ? rawDeliveryId
    : undefined;
  const eventKey = {
    provider: "chatwoot-agent-bot",
    eventId: messageId,
  };

  try {
    const existing = await db.webhookEvent.findUnique({
      where: { provider_eventId: eventKey },
    });

    if (existing?.eventType === "PROCESSED") {
      return NextResponse.json(
        { accepted: true, duplicate: true },
        { status: 200 },
      );
    }

    if (existing?.eventType === "PROCESSING") {
      return NextResponse.json(
        { error: "message_processing_in_progress" },
        { status: 500 },
      );
    }

    if (existing?.eventType === "FAILED") {
      const retry = await db.webhookEvent.updateMany({
        where: { ...eventKey, eventType: "FAILED" },
        data: { eventType: "PROCESSING", receivedAt: new Date() },
      });
      if (retry.count !== 1) {
        return NextResponse.json(
          { error: "message_processing_in_progress" },
          { status: 500 },
        );
      }
    } else {
      await db.webhookEvent.create({
        data: { ...eventKey, eventType: "PROCESSING" },
      });
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "message_processing_in_progress" },
        { status: 500 },
      );
    }

    console.error("chatwoot_agent_bot_idempotency_failed", {
      messageId,
      deliveryId,
      error,
    });
    return NextResponse.json(
      { error: "idempotency_check_failed" },
      { status: 500 },
    );
  }

  try {
    await processAgentMessage({
      content: event.content.trim(),
      conversationId: String(event.conversation.id),
      accountId,
      baseUrl,
      token,
      humanAgentId,
    });
  } catch (error) {
    console.error("chatwoot_agent_bot_failed", {
      messageId,
      deliveryId,
      error,
    });
    try {
      await db.webhookEvent.update({
        where: { provider_eventId: eventKey },
        data: { eventType: "FAILED" },
      });
    } catch (recordError) {
      console.error("chatwoot_agent_bot_failure_record_failed", {
        messageId,
        recordError,
      });
    }

    return NextResponse.json(
      { error: "agent_bot_processing_failed" },
      { status: 500 },
    );
  }

  try {
    await db.webhookEvent.update({
      where: { provider_eventId: eventKey },
      data: { eventType: "PROCESSED" },
    });
  } catch (error) {
    // The Chatwoot reply/handoff succeeded. Do not invite a duplicate reply
    // by asking Chatwoot to retry only because ledger finalization failed.
    console.error("chatwoot_agent_bot_ledger_finalize_failed", {
      messageId,
      error,
    });
  }

  return NextResponse.json(
    { accepted: true },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}
