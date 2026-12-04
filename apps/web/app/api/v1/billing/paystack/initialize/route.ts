import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { getRequestId } from "@/lib/security/request-id";
import { getClientIp } from "@/lib/security/client-ip";
import { enforcePublicRateLimit } from "@/lib/security/rate-limit";
import { newId, newPaymentReference, recordOutboxEvent } from "@/lib/platform/lifecycle";
import { validateProductionEnv } from "@/lib/security/env";
import { Prisma } from "@prisma/client";
import { canonicalAppUrl, isTrustedPaystackCheckoutUrl } from "@/lib/commercial/urls";

const MAX_BODY_BYTES = 4_096;

type PaystackInitializePayload = { status?: boolean; data?: { authorization_url?: string; reference?: string }; message?: string };

type PaymentAttempt = {
  id: string;
  status: string;
  providerReference: string;
  authorizationUrl: string | null;
  createdAt: Date;
};

function checkoutResponse(request: Request, authorizationUrl: string, reference: string, requestId: string, duplicate = false) {
  if (request.headers.get("accept")?.includes("text/html")) return NextResponse.redirect(new URL(authorizationUrl), 303);
  return NextResponse.json({ authorizationUrl, reference, duplicate, requestId }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
}

function attemptConflict(requestId: string, error: string, status = 409) {
  return NextResponse.json({ error, requestId }, { status, headers: { "cache-control": "no-store", "x-request-id": requestId } });
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const limit = await enforcePublicRateLimit(`payment-initialize:${getClientIp(request)}`, "expensive");
    if (!limit.allowed) return NextResponse.json({ error: "rate_limited", requestId }, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(limit.retryAfter ?? 60), "x-request-id": requestId } });
    validateProductionEnv({ billing: true });

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return attemptConflict(requestId, "payload_too_large", 413);
    const bodyText = await request.text();
    if (new TextEncoder().encode(bodyText).byteLength > MAX_BODY_BYTES) return attemptConflict(requestId, "payload_too_large", 413);

    let tokenValue: unknown;
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      tokenValue = new URLSearchParams(bodyText).get("token");
    } else {
      const parsed: unknown = JSON.parse(bodyText);
      tokenValue = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>).token : undefined;
    }
    if (typeof tokenValue !== "string" || tokenValue.length < 32 || tokenValue.length > 256) return attemptConflict(requestId, "invalid_request", 400);

    const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
    if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 255) return attemptConflict(requestId, "idempotency_key_required", 400);

    const tokenHash = createHash("sha256").update(tokenValue).digest("hex");
    const token = await db.$queryRaw<Array<{ entityId: string; expiresAt: Date; consumedAt: Date | null }>>`
      SELECT "entityId","expiresAt","consumedAt"
      FROM "CommercialToken"
      WHERE "kind"='payment' AND "tokenHash"=${tokenHash}
      LIMIT 1
    `;
    if (!token[0] || token[0].consumedAt || token[0].expiresAt <= new Date()) return attemptConflict(requestId, "payment_link_invalid", 404);

    const invoiceRows = await db.$queryRaw<Array<{ id: string; organizationId: string; customerEmail: string | null; amountMinor: number; currency: string; status: string; paymentAccessRequired: boolean }>>`
      SELECT "id","organizationId","customerEmail","amountMinor","currency","status","paymentAccessRequired"
      FROM "Invoice"
      WHERE "id"=${token[0].entityId}
      LIMIT 1
    `;
    const invoice = invoiceRows[0];
    if (!invoice || !invoice.paymentAccessRequired || !invoice.customerEmail || !["sent","failed","overdue"].includes(invoice.status)) return attemptConflict(requestId, "invoice_not_payable");
    if (!Number.isSafeInteger(invoice.amountMinor) || invoice.amountMinor <= 0) return attemptConflict(requestId, "invalid_invoice_amount");
    const currency = invoice.currency.toUpperCase();
    if (!["NGN", "GHS", "KES", "ZAR", "USD"].includes(currency)) return attemptConflict(requestId, "currency_not_supported");

    const sameKey = await db.$queryRaw<PaymentAttempt[]>(Prisma.sql`
      SELECT id,status,"providerReference","authorizationUrl","createdAt"
      FROM "Payment"
      WHERE "invoiceId"=${invoice.id} AND provider='paystack' AND "idempotencyKey"=${idempotencyKey}
      LIMIT 1
    `);
    if (sameKey[0]) {
      if (sameKey[0].status === "PENDING" && sameKey[0].authorizationUrl) return checkoutResponse(request, sameKey[0].authorizationUrl, sameKey[0].providerReference, requestId, true);
      if (sameKey[0].status === "FAILED") return attemptConflict(requestId, "payment_attempt_failed");
      if (["SUCCEEDED", "REFUNDED"].includes(sameKey[0].status)) return attemptConflict(requestId, "invoice_already_settled");
    }

    const active = await db.$queryRaw<PaymentAttempt[]>(Prisma.sql`
      SELECT id,status,"providerReference","authorizationUrl","createdAt"
      FROM "Payment"
      WHERE "invoiceId"=${invoice.id} AND provider='paystack' AND status IN ('CREATED','PENDING')
      ORDER BY "createdAt" DESC
      LIMIT 1
    `);
    if (active[0]) {
      if (active[0].status === "PENDING" && active[0].authorizationUrl) return checkoutResponse(request, active[0].authorizationUrl, active[0].providerReference, requestId, true);
      if (active[0].status === "PENDING") return attemptConflict(requestId, "payment_attempt_unavailable");
      const ageMs = Date.now() - active[0].createdAt.getTime();
      if (ageMs < 120_000) return attemptConflict(requestId, "payment_attempt_initializing");
      await db.$executeRaw`
        UPDATE "Payment" SET status='FAILED',"failureReason"='initialization_timeout',"updatedAt"=NOW()
        WHERE id=${active[0].id} AND status='CREATED'
      `;
      if (sameKey[0]?.id === active[0].id) return attemptConflict(requestId, "payment_attempt_failed");
    }

    const paymentId = newId();
    const reference = newPaymentReference(invoice.id);
    try {
      await db.$executeRaw`
        INSERT INTO "Payment" ("id","invoiceId","organizationId","provider","providerReference","status","amountMinor","currency","idempotencyKey")
        VALUES (${paymentId},${invoice.id},${invoice.organizationId},'paystack',${reference},'CREATED',${invoice.amountMinor},${invoice.currency},${idempotencyKey})
      `;
    } catch (error) {
      const raced = await db.$queryRaw<PaymentAttempt[]>(Prisma.sql`
        SELECT id,status,"providerReference","authorizationUrl"
        FROM "Payment"
        WHERE "invoiceId"=${invoice.id} AND provider='paystack' AND status IN ('CREATED','PENDING')
        ORDER BY "createdAt" DESC
        LIMIT 1
      `);
      if (raced[0]?.status === "PENDING" && raced[0].authorizationUrl) return checkoutResponse(request, raced[0].authorizationUrl, raced[0].providerReference, requestId, true);
      if (raced[0]) return attemptConflict(requestId, "payment_attempt_initializing");
      throw error;
    }

    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) {
      await db.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"='billing_not_configured',"updatedAt"=NOW() WHERE id=${paymentId}`;
      return attemptConflict(requestId, "billing_not_configured", 503);
    }

    let payload: PaystackInitializePayload | null = null;
    let providerStatus = 0;
    try {
      const response = await fetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: String(invoice.amountMinor),
          currency,
          email: invoice.customerEmail,
          reference,
          metadata: { invoiceId: invoice.id, organizationId: invoice.organizationId, paymentId },
          callback_url: canonicalAppUrl(`/payment/callback?reference=${encodeURIComponent(reference)}`),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      providerStatus = response.status;
      payload = await response.json().catch(() => null) as PaystackInitializePayload | null;
    } catch (error) {
      await db.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"='provider_network_error',"updatedAt"=NOW() WHERE id=${paymentId} AND status='CREATED'`;
      console.error("paystack_initialize_network_error", { requestId, errorClass: error instanceof Error ? error.constructor.name : "unknown" });
      return attemptConflict(requestId, "payment_initialization_failed", 502);
    }

    const authorizationUrl = payload?.data?.authorization_url;
    if (!providerStatus || providerStatus < 200 || providerStatus >= 300 || !payload?.status || payload.data?.reference !== reference || !authorizationUrl || !isTrustedPaystackCheckoutUrl(authorizationUrl)) {
      await db.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"=${String(payload?.message ?? `Paystack HTTP ${providerStatus}`).slice(0, 500)},"updatedAt"=NOW() WHERE id=${paymentId} AND status='CREATED'`;
      return attemptConflict(requestId, "payment_initialization_failed", 502);
    }

    try {
      await db.$transaction(async (tx) => {
        const updated = await tx.$executeRaw`
          UPDATE "Payment"
          SET status='PENDING',"authorizationUrl"=${authorizationUrl},"updatedAt"=NOW()
          WHERE id=${paymentId} AND status='CREATED'
        `;
        if (updated !== 1) throw new Error("payment_attempt_state_race");
        await recordOutboxEvent({
          eventKey: `payment.initialized:${paymentId}`,
          eventType: "payment.initialized",
          aggregateType: "payment",
          aggregateId: paymentId,
          organizationId: invoice.organizationId,
          payload: { invoiceId: invoice.id, paymentId, provider: "paystack", reference },
          tx,
        });
      });
    } catch (error) {
      await db.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"='local_persistence_failed',"updatedAt"=NOW() WHERE id=${paymentId} AND status IN ('CREATED','PENDING')`;
      throw error;
    }

    return checkoutResponse(request, authorizationUrl, reference, requestId);
  } catch (error) {
    if (error instanceof SyntaxError) return attemptConflict(requestId, "invalid_json", 400);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return attemptConflict(requestId, "payment_attempt_conflict");
    console.error("paystack_initialize_failed", { requestId, errorClass: error instanceof Error ? error.constructor.name : "unknown" });
    return attemptConflict(requestId, "service_unavailable", 503);
  }
}
