import { after, NextResponse } from "next/server";
import { z } from "zod";
import { answerSalesQuestion } from "@/lib/sales-assistant";
import { db } from "@/lib/db";
import { requestsHumanHandoff, verifyChatwootWebhookSignature } from "@/lib/chatwoot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 32_768;
const webhookSchema = z.object({
  event: z.string(),
  id: z.union([z.string(), z.number()]).optional(),
  content: z.string().max(4_000).optional(),
  message_type: z.union([z.string(), z.number()]).optional(),
  private: z.boolean().optional(),
  sender: z.object({ type: z.string() }).optional(),
  account: z.object({ id: z.union([z.string(), z.number()]) }).optional(),
  inbox: z.object({ id: z.union([z.string(), z.number()]) }).optional(),
  conversation: z.object({
    id: z.union([z.string(), z.number()]),
    status: z.string().optional(),
  }).optional(),
});

function safeBaseUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

async function chatwootRequest(url: URL, token: string, path: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
  const response = await fetch(new URL(path, url), {
    method,
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "api_access_token": token,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Chatwoot API returned ${response.status}`);
}

async function processAgentMessage(input: {
  messageId: string;
  content: string;
  conversationId: string;
  accountId: string;
  baseUrl: URL;
  token: string;
}) {
  const { messageId, content, conversationId, accountId, baseUrl, token } = input;
  const prefix = `api/v1/accounts/${encodeURIComponent(accountId)}/conversations/${encodeURIComponent(conversationId)}`;

  if (requestsHumanHandoff(content)) {
    await chatwootRequest(baseUrl, token, `${prefix}/messages`, "POST", {
      content: "I’ll bring a Tinlance team member into this conversation. Please avoid sharing passwords, API keys, or confidential customer data.",
      message_type: "outgoing",
      private: false,
    });
    await chatwootRequest(baseUrl, token, prefix, "PATCH", { status: "open" });
    return;
  }

  const answer = await answerSalesQuestion({ message: content, history: [] });
  if (answer.confidence === "UNKNOWN" || answer.intent === "PRIVATE_DATA_REQUEST" || answer.intent === "UNSUPPORTED_REQUEST") {
    await chatwootRequest(baseUrl, token, `${prefix}/messages`, "POST", {
      content: "This question needs a Tinlance team member. I’m handing the conversation over now. Please avoid sharing credentials, secrets, or confidential customer data.",
      message_type: "outgoing",
      private: false,
    });
    await chatwootRequest(baseUrl, token, prefix, "PATCH", { status: "open" });
    return;
  }

  const sourceList = answer.citations.slice(0, 3).map((citation) => citation.title).join("; ");
  const contentWithSources = sourceList ? `${answer.answer}\n\nPublic sources: ${sourceList}` : answer.answer;
  await chatwootRequest(baseUrl, token, `${prefix}/messages`, "POST", {
    content: contentWithSources.slice(0, 6_000),
    message_type: "outgoing",
    private: false,
  });

  // Keep a durable idempotency record only after a successful Chatwoot response.
  await db.webhookEvent.create({
    data: { provider: "chatwoot-agent-bot", eventId: messageId, eventType: "message_created" },
  });
}

export async function POST(request: Request) {
  const secret = process.env.CHATWOOT_AGENT_BOT_SECRET;
  const token = process.env.CHATWOOT_AGENT_BOT_TOKEN;
  const accountId = process.env.CHATWOOT_ACCOUNT_ID;
  const baseUrl = safeBaseUrl(process.env.CHATWOOT_BASE_URL);
  if (!secret || !token || !accountId || !baseUrl) {
    return NextResponse.json({ error: "chatwoot_agent_not_configured" }, { status: 503 });
  }

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  if (!verifyChatwootWebhookSignature({
    rawBody,
    timestamp: request.headers.get("x-chatwoot-timestamp"),
    signature: request.headers.get("x-chatwoot-signature"),
    secret,
  })) {
    return NextResponse.json({ error: "invalid_webhook_signature" }, { status: 401 });
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = webhookSchema.safeParse(rawPayload);
  if (!parsed.success) return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  const event = parsed.data;
  if (event.event !== "message_created" || !event.conversation || !event.id) {
    return NextResponse.json({ accepted: true, ignored: true }, { status: 200 });
  }

  if (String(event.account?.id ?? "") !== accountId) {
    return NextResponse.json({ error: "account_mismatch" }, { status: 403 });
  }

  const configuredInboxId = process.env.CHATWOOT_INBOX_ID;
  if (configuredInboxId && String(event.inbox?.id ?? "") !== configuredInboxId) {
    return NextResponse.json({ accepted: true, ignored: true }, { status: 200 });
  }

  const isIncoming = event.message_type === "incoming" || event.message_type === 0;
  if (!isIncoming || event.private || event.sender?.type !== "contact" || event.conversation.status !== "pending" || !event.content?.trim()) {
    return NextResponse.json({ accepted: true, ignored: true }, { status: 200 });
  }

  const messageId = String(event.id);
  try {
    await db.webhookEvent.findUniqueOrThrow({
      where: { provider_eventId: { provider: "chatwoot-agent-bot", eventId: messageId } },
    });
    return NextResponse.json({ accepted: true, duplicate: true }, { status: 200 });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "P2025") {
      // A lookup failure other than not-found must not authorize processing.
      if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
        // Continue: no idempotency record exists yet.
      } else {
        return NextResponse.json({ error: "idempotency_check_failed" }, { status: 503 });
      }
    }
  }

  after(async () => {
    try {
      await processAgentMessage({
        messageId,
        content: event.content!.trim(),
        conversationId: String(event.conversation!.id),
        accountId,
        baseUrl,
        token,
      });
    } catch (error) {
      console.error("chatwoot_agent_bot_failed", { messageId, error });
    }
  });

  return NextResponse.json({ accepted: true }, { status: 202, headers: { "cache-control": "no-store" } });
}
