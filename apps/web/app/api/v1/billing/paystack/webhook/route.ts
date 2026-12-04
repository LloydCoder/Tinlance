import { Prisma } from "@prisma/client";
import { after, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { paystackEventId, verifyPaystackSignature } from "@/lib/operations/paystack";
import { getRequestId } from "@/lib/security/request-id";
import { validateProductionEnv } from "@/lib/security/env";
import { auditCommercialTransition, createOnboarding, newId, recordOutboxEvent, requestProvisioning } from "@/lib/platform/lifecycle";
import { processOutboxBatch } from "@/lib/platform/outbox";

const MAX_BODY_BYTES = 65_536;
const STATUS_BY_EVENT: Record<string, string> = { "charge.success": "paid", "charge.failed": "failed", "refund.processed": "refunded", "invoice.payment_failed": "failed" };
type PaystackPayload = { event?: string; data?: { id?: number | string; reference?: string; status?: string; amount?: number; currency?: string } };
function canTransition(current: string, next: string) { if (current === next) return true; if (current === "refunded") return false; if (current === "paid") return next === "refunded"; if (next === "refunded") return current === "paid"; if (next === "paid") return ["draft", "sent", "overdue", "failed"].includes(current); if (next === "failed") return ["draft", "sent", "overdue", "failed"].includes(current); return false; }

export async function POST(request: Request) {
  const requestId = getRequestId(request); const jsonHeaders = { "cache-control": "no-store", "x-request-id": requestId } as const;
  try { validateProductionEnv({ billing: true }); } catch { return NextResponse.json({ error: "billing_not_configured", requestId }, { status: 503, headers: jsonHeaders }); }
  const payload = await request.text();
  if (new TextEncoder().encode(payload).byteLength > MAX_BODY_BYTES) return NextResponse.json({ error: "payload_too_large", requestId }, { status: 413, headers: jsonHeaders });
  const signature = request.headers.get("x-paystack-signature") ?? ""; const secret = process.env.PAYSTACK_SECRET_KEY ?? "";
  if (!verifyPaystackSignature(payload, signature, secret)) return NextResponse.json({ error: "invalid_signature", requestId }, { status: 401, headers: jsonHeaders });
  let body: PaystackPayload | null; try { body = JSON.parse(payload) as PaystackPayload; } catch { body = null; }
  if (!body || typeof body.event !== "string" || !body.data) return NextResponse.json({ error: "invalid_payload", requestId }, { status: 400, headers: jsonHeaders });
  const eventType = body.event; const data = body.data; const reference = typeof data.reference === "string" ? data.reference : null; const eventId = paystackEventId(eventType, data.id, reference, payload); const nextStatus = STATUS_BY_EVENT[eventType];

  try {
    await db.$transaction(async (tx) => {
      try { await tx.webhookEvent.create({ data: { provider: "paystack", eventId, eventType } }); }
      catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("duplicate_webhook"); throw error; }
      if (!nextStatus || !reference) { await tx.auditEvent.create({ data: { action: `paystack.${eventType}`, resourceType: "webhook", resourceId: eventId, requestId, metadata: { reference, eventType } } }); return; }
      const paymentMatches = await tx.$queryRaw<Array<{ id: string; invoiceId: string; organizationId: string; status: string; amountMinor: number; currency: string }>>`
        SELECT "id","invoiceId","organizationId","status","amountMinor","currency"
        FROM "Payment"
        WHERE "provider"='paystack' AND "providerReference"=${reference}
        LIMIT 2
      `;
      const paymentRecord = paymentMatches[0] ?? null;
      let invoice = paymentRecord
        ? await tx.invoice.findUnique({ where: { id: paymentRecord.invoiceId }, select: { id: true, organizationId: true, status: true, amountMinor: true, currency: true } })
        : null;
      if (!paymentRecord) {
        const legacyInvoices = await tx.invoice.findMany({ where: { externalId: reference }, take: 2, select: { id: true, organizationId: true, status: true, amountMinor: true, currency: true } });
        if (legacyInvoices.length === 1) invoice = legacyInvoices[0];
        else { await tx.auditEvent.create({ data: { action: `paystack.${eventType}.unmatched`, resourceType: "webhook", resourceId: eventId, requestId, metadata: { reference, eventType, matchCount: legacyInvoices.length } } }); return; }
      }
      if (!invoice || (paymentRecord && paymentRecord.organizationId !== invoice.organizationId)) {
        await tx.auditEvent.create({ data: { action: `paystack.${eventType}.unmatched`, resourceType: "webhook", resourceId: eventId, requestId, metadata: { reference, eventType, matchCount: 0 } } });
        return;
      }
      const customerRows = await tx.$queryRaw<Array<{ customerEmail: string | null }>>`SELECT "customerEmail" FROM "Invoice" WHERE "id" = ${invoice.id} LIMIT 1`;
      const customerEmail = customerRows[0]?.customerEmail ?? null;
      if (typeof data.amount !== "number" || typeof data.currency !== "string" || data.amount !== invoice.amountMinor || data.currency.toUpperCase() !== invoice.currency.toUpperCase() || (paymentRecord && (data.amount !== paymentRecord.amountMinor || data.currency.toUpperCase() !== paymentRecord.currency.toUpperCase()))) {
        await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: `paystack.${eventType}.amount_mismatch`, resourceType: "invoice", resourceId: invoice.id, requestId, metadata: { eventId, reference, eventType, expectedAmount: invoice.amountMinor, receivedAmount: data.amount, expectedCurrency: invoice.currency, receivedCurrency: data.currency } } });
        await tx.$executeRaw`INSERT INTO "ReconciliationException" ("id", "organizationId", "invoiceId", "type", "details") VALUES (${newId()}, ${invoice.organizationId}, ${invoice.id}, 'AMOUNT_OR_CURRENCY_MISMATCH', ${JSON.stringify({ eventId, reference, eventType, receivedAmount: data.amount, receivedCurrency: data.currency })}::jsonb)`;
        return;
      }
      const providerTransactionId = data.id == null ? null : String(data.id);
      const paymentRows = paymentRecord ? [{ id: paymentRecord.id, status: paymentRecord.status }] : await tx.$queryRaw<Array<{ id: string; status: string }>>`SELECT "id", "status" FROM "Payment" WHERE "provider" = 'paystack' AND "providerReference" = ${reference} LIMIT 1`;
      if (invoice.status === "paid" && nextStatus === "paid" && paymentRows[0]?.status === "SUCCEEDED") {
        await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: "paystack.charge.success.replay", resourceType: "payment", resourceId: paymentRows[0].id, requestId, metadata: { eventId, reference } } });
        return;
      }
      if (["paid", "refunded"].includes(invoice.status) && nextStatus === "paid") {
        const duplicatePaymentId = paymentRows[0]?.id ?? newId();
        if (paymentRows[0]) {
          await tx.$executeRaw`UPDATE "Payment" SET status='SUCCEEDED',"providerTransactionId"=COALESCE(${providerTransactionId},"providerTransactionId"),"lastProviderEventId"=${eventId},"updatedAt"=NOW() WHERE id=${duplicatePaymentId}`;
        } else {
          await tx.$executeRaw`INSERT INTO "Payment" ("id","invoiceId","organizationId","provider","providerReference","providerTransactionId","status","amountMinor","currency","lastProviderEventId") VALUES (${duplicatePaymentId},${invoice.id},${invoice.organizationId},'paystack',${reference},${providerTransactionId},'SUCCEEDED',${invoice.amountMinor},${invoice.currency},${eventId}) ON CONFLICT ("providerReference") DO NOTHING`;
        }
        const exceptionType = invoice.status === "paid" ? "DUPLICATE_SUCCESSFUL_PAYMENT" : "PAYMENT_AFTER_REFUND";
        await tx.$executeRaw`INSERT INTO "ReconciliationException" ("id","organizationId","invoiceId","type","details") VALUES (${newId()},${invoice.organizationId},${invoice.id},${exceptionType},${JSON.stringify({ eventId, reference, paymentId: duplicatePaymentId, providerTransactionId, invoiceStatus: invoice.status })}::jsonb)`;
        await tx.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"='superseded_by_terminal_invoice',"updatedAt"=NOW() WHERE "invoiceId"=${invoice.id} AND provider='paystack' AND status IN ('CREATED','PENDING') AND id <> ${duplicatePaymentId}`;
        await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: "paystack.charge.success.reconciliation_required", resourceType: "payment", resourceId: duplicatePaymentId, requestId, metadata: { eventId, reference, invoiceStatus: invoice.status, exceptionType } } });
        await recordOutboxEvent({ eventKey: `payment.reconciliation.required:${duplicatePaymentId}:${eventId}`, eventType: "payment.reconciliation.required", aggregateType: "payment", aggregateId: duplicatePaymentId, organizationId: invoice.organizationId, payload: { paymentId: duplicatePaymentId, invoiceId: invoice.id, reference, exceptionType, eventId }, tx });
        return;
      }
      if (["paid", "refunded"].includes(invoice.status) && nextStatus === "failed") {
        const failedPaymentId = paymentRows[0]?.id;
        if (paymentRows[0] && ["SUCCEEDED", "REFUNDED"].includes(paymentRows[0].status)) {
          await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: "paystack.charge.failed.stale_event", resourceType: "payment", resourceId: paymentRows[0].id, requestId, metadata: { eventId, reference, invoiceStatus: invoice.status, paymentStatus: paymentRows[0].status } } });
          return;
        }
        if (failedPaymentId) await tx.$executeRaw`UPDATE "Payment" SET status='FAILED',"lastProviderEventId"=${eventId},"updatedAt"=NOW() WHERE id=${failedPaymentId} AND status IN ('CREATED','PENDING','FAILED')`;
        await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: "paystack.charge.failed.after_terminal_invoice", resourceType: "payment", resourceId: failedPaymentId ?? invoice.id, requestId, metadata: { eventId, reference, invoiceStatus: invoice.status } } });
        return;
      }
      if (!canTransition(invoice.status, nextStatus)) { await tx.auditEvent.create({ data: { organizationId: invoice.organizationId, action: `paystack.${eventType}.invalid_transition`, resourceType: "invoice", resourceId: invoice.id, requestId, metadata: { eventId, reference, eventType, previousStatus: invoice.status, nextStatus } } }); return; }
      let paymentId = paymentRows[0]?.id ?? null;
      const paymentStatus = nextStatus === "paid" ? "SUCCEEDED" : nextStatus === "refunded" ? "REFUNDED" : "FAILED";
      if (!paymentId) { paymentId = newId(); await tx.$executeRaw`INSERT INTO "Payment" ("id", "invoiceId", "organizationId", "provider", "providerReference", "providerTransactionId", "status", "amountMinor", "currency", "lastProviderEventId") VALUES (${paymentId}, ${invoice.id}, ${invoice.organizationId}, 'paystack', ${reference}, ${providerTransactionId}, ${paymentStatus}, ${invoice.amountMinor}, ${invoice.currency}, ${eventId}) ON CONFLICT ("providerReference") DO UPDATE SET "providerTransactionId" = EXCLUDED."providerTransactionId", "status" = EXCLUDED."status", "lastProviderEventId" = EXCLUDED."lastProviderEventId", "updatedAt" = NOW()`; }
      else await tx.$executeRaw`UPDATE "Payment" SET "status" = ${paymentStatus}, "providerTransactionId" = COALESCE(${providerTransactionId}, "providerTransactionId"), "lastProviderEventId" = ${eventId}, "updatedAt" = NOW() WHERE "id" = ${paymentId}`;
      if (invoice.status !== nextStatus) await tx.invoice.update({ where: { id: invoice.id }, data: { status: nextStatus } });
      if (nextStatus === "paid") await tx.$executeRaw`UPDATE "Invoice" SET "paidAt" = NOW() WHERE "id" = ${invoice.id}`;
      if (nextStatus === "paid") await tx.$executeRaw`UPDATE "Payment" SET status='FAILED',"failureReason"='superseded_by_paid_invoice',"updatedAt"=NOW() WHERE "invoiceId"=${invoice.id} AND provider='paystack' AND status IN ('CREATED','PENDING') AND id <> ${paymentId}`;
      await auditCommercialTransition({ organizationId: invoice.organizationId, action: `payment.${nextStatus === "paid" ? "succeeded" : nextStatus}`, resourceType: "payment", resourceId: paymentId, requestId, previousState: paymentRows[0]?.status ?? "CREATED", newState: paymentStatus, metadata: { provider: "paystack", reference, providerTransactionId }, tx });
      await auditCommercialTransition({ organizationId: invoice.organizationId, action: `invoice.${nextStatus}`, resourceType: "invoice", resourceId: invoice.id, requestId, previousState: invoice.status, newState: nextStatus, metadata: { reference, eventId }, tx });

      if (nextStatus === "paid") {
        const commercial = await tx.$queryRaw<Array<{ proposalId: string | null; title: string; pricing: unknown }>>`SELECT i."proposalId", p."title", pv."pricing" FROM "Invoice" i LEFT JOIN "Proposal" p ON p."id" = i."proposalId" LEFT JOIN "ProposalVersion" pv ON pv."proposalId" = p."id" AND pv."version" = p."currentVersion" WHERE i."id" = ${invoice.id} LIMIT 1`;
        const proposalId = commercial[0]?.proposalId ?? null; const pricing = commercial[0]?.pricing && typeof commercial[0]?.pricing === "object" ? commercial[0].pricing as Record<string, unknown> : {};
        const product = typeof pricing.product === "string" ? pricing.product : "FDE engagement"; const capability = typeof pricing.capability === "string" ? pricing.capability : "fde-engagement";
        const entitlementRows = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO "Entitlement" ("id", "organizationId", "product", "capability", "sourceType", "sourceId", "proposalId", "invoiceId", "paymentId", "status") VALUES (${newId()}, ${invoice.organizationId}, ${product}, ${capability}, 'PAYMENT', ${paymentId}, ${proposalId}, ${invoice.id}, ${paymentId}, 'ACTIVE') ON CONFLICT ("organizationId", "product", "capability", "sourceType", "sourceId") DO UPDATE SET "status" = 'ACTIVE', "paymentId" = EXCLUDED."paymentId", "updatedAt" = NOW() RETURNING "id"`;
        const entitlementId = entitlementRows[0].id;
        const client = await tx.client.upsert({ where: { organizationId: invoice.organizationId }, update: { status: "active" }, create: { organizationId: invoice.organizationId, status: "active" }, select: { id: true } });
        const existingEngagement = proposalId ? await tx.engagement.findUnique({ where: { proposalId }, select: { id: true } }) : null;
        const engagement = existingEngagement ?? await tx.engagement.create({ data: { organizationId: invoice.organizationId, clientId: client.id, proposalId, name: commercial[0]?.title ?? product, scope: `Commercial fulfillment for invoice ${invoice.id}`, commercialValueMinor: invoice.amountMinor, currency: invoice.currency, deliveryModel: "PROJECT", status: "ACTIVE" }, select: { id: true } });
        await tx.$executeRaw`UPDATE "Invoice" SET "engagementId" = ${engagement.id} WHERE "id" = ${invoice.id}`;
        await createOnboarding({ organizationId: invoice.organizationId, entitlementId, engagementId: engagement.id, tx });
        await requestProvisioning({ organizationId: invoice.organizationId, entitlementId, product: "Tinlance Workspace", tx });
        await auditCommercialTransition({ organizationId: invoice.organizationId, action: "entitlement.activated", resourceType: "entitlement", resourceId: entitlementId, requestId, newState: "ACTIVE", metadata: { invoiceId: invoice.id, paymentId, product, capability }, tx });
        await recordOutboxEvent({ eventKey: `payment.succeeded:${paymentId}`, eventType: "payment.succeeded", aggregateType: "payment", aggregateId: paymentId, organizationId: invoice.organizationId, payload: { paymentId, invoiceId: invoice.id, entitlementId }, tx });
        if (customerEmail) await recordOutboxEvent({ eventKey: `email.payment.succeeded:${invoice.id}`, eventType: "email.payment.succeeded", aggregateType: "invoice", aggregateId: invoice.id, organizationId: invoice.organizationId, payload: { recipient: customerEmail, invoiceId: invoice.id }, tx });
        await recordOutboxEvent({ eventKey: `entitlement.activated:${entitlementId}`, eventType: "entitlement.created", aggregateType: "entitlement", aggregateId: entitlementId, organizationId: invoice.organizationId, payload: { entitlementId, invoiceId: invoice.id, paymentId }, tx });
        await recordOutboxEvent({ eventKey: `onboarding.started:${entitlementId}`, eventType: "onboarding.started", aggregateType: "entitlement", aggregateId: entitlementId, organizationId: invoice.organizationId, payload: { entitlementId, engagementId: engagement.id }, tx });
      } else if (nextStatus === "refunded") {
        await tx.$executeRaw`UPDATE "Entitlement" SET "status" = 'REVOKED', "updatedAt" = NOW() WHERE "paymentId" = ${paymentId} AND "status" = 'ACTIVE'`;
        await tx.$executeRaw`UPDATE "Onboarding" SET "status" = 'BLOCKED', "updatedAt" = NOW() WHERE "entitlementId" IN (SELECT "id" FROM "Entitlement" WHERE "paymentId" = ${paymentId})`;
        await recordOutboxEvent({ eventKey: `payment.refunded:${paymentId}`, eventType: "entitlement.revoked", aggregateType: "payment", aggregateId: paymentId, organizationId: invoice.organizationId, payload: { paymentId, invoiceId: invoice.id, reason: "refund.processed" }, tx });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "duplicate_webhook") return NextResponse.json({ received: true, duplicate: true, requestId }, { headers: jsonHeaders });
    console.error("paystack_webhook_processing_failed", { requestId, error });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: jsonHeaders });
  }
  after(() => processOutboxBatch().catch((error) => console.error("outbox_after_failed", { requestId, error })));
  return NextResponse.json({ received: true, requestId }, { headers: jsonHeaders });
}
