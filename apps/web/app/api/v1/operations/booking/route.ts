import { Prisma, OpportunityStage } from "@prisma/client";
import { NextResponse } from "next/server";
import { assessmentBookingSchema } from "@/lib/operations/contracts";
import { getRequestId } from "@/lib/security/request-id";
import { getClientIp } from "@/lib/security/client-ip";
import { enforcePublicRateLimit } from "@/lib/security/rate-limit";
import { validateProductionEnv } from "@/lib/security/env";
import { recordGrowthEvent } from "@/lib/growth/events";
import { db } from "@/lib/db";
import { isBookableSlot, isSameBookingRequest } from "@/lib/commercial/booking";
import { assertTransition } from "@/lib/commercial/workflow";

const MAX_BODY_BYTES = 16_384;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export async function POST(request: Request) {
  const requestId = getRequestId(request); const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null;
  if (idempotencyKey && idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) return NextResponse.json({ error: "invalid_idempotency_key", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  try {
    validateProductionEnv(); const limit = await enforcePublicRateLimit(`booking:${getClientIp(request)}`);
    if (!limit.allowed) return NextResponse.json({ error: "rate_limited", requestId }, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(limit.retryAfter ?? 60), "x-request-id": requestId } });
    const bodyText = await request.text();
    if (new TextEncoder().encode(bodyText).byteLength > MAX_BODY_BYTES) return NextResponse.json({ error: "payload_too_large", requestId }, { status: 413, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    let raw: unknown; try { raw = JSON.parse(bodyText); } catch { return NextResponse.json({ error: "invalid_json", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } }); }
    const parsed = assessmentBookingSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: "invalid_request", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    const startsAt = new Date(parsed.data.startsAt);
    if (!Number.isFinite(startsAt.getTime()) || startsAt.getTime() <= Date.now() || !isBookableSlot(startsAt, parsed.data.timezone)) return NextResponse.json({ error: "slot_unavailable", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    let result: { id: string; duplicate: boolean; opportunityId: string | null };
    try {
      result = await db.$transaction(async (tx) => {
        if (idempotencyKey) { const existing = await tx.booking.findUnique({ where: { idempotencyKey }, select: { id: true, opportunityId: true, organizationName: true, contactName: true, email: true, startsAt: true, timezone: true, notes: true } }); if (existing) { if (!isSameBookingRequest(existing, { ...parsed.data, startsAt })) throw new Error("idempotency_key_reused"); return { id: existing.id, duplicate: true, opportunityId: existing.opportunityId }; } }
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('tinlance:booking'), hashtext(${startsAt.toISOString()}))`;
        if (idempotencyKey) { const existing = await tx.booking.findUnique({ where: { idempotencyKey }, select: { id: true, opportunityId: true, organizationName: true, contactName: true, email: true, startsAt: true, timezone: true, notes: true } }); if (existing) { if (!isSameBookingRequest(existing, { ...parsed.data, startsAt })) throw new Error("idempotency_key_reused"); return { id: existing.id, duplicate: true, opportunityId: existing.opportunityId }; } }
        const assessment = await tx.assessment.findUnique({ where: { idempotencyKey: parsed.data.assessmentReference }, select: { id: true, leadId: true, opportunity: { select: { id: true, stage: true } }, lead: { select: { email: true } } } });
        if (!assessment || assessment.lead.email.toLowerCase() !== parsed.data.email.toLowerCase()) throw new Error("booking_assessment_mismatch");
        const leadId = assessment.leadId; const assessmentId = assessment.id; const opportunity = assessment.opportunity;
        if (!opportunity) throw new Error("booking_opportunity_missing");
        const opportunityId = opportunity.id;
        const existingAssessmentBooking = await tx.booking.findUnique({ where: { assessmentId }, select: { id: true } });
        if (existingAssessmentBooking) throw new Error("booking_already_exists");
        if (opportunity.stage === OpportunityStage.BOOKING_PENDING) {
          assertTransition(OpportunityStage.BOOKING_PENDING, OpportunityStage.BOOKED);
        } else {
          assertTransition(opportunity.stage, OpportunityStage.BOOKING_PENDING);
          assertTransition(OpportunityStage.BOOKING_PENDING, OpportunityStage.BOOKED);
        }
        const existingSlot = await tx.booking.findFirst({ where: { startsAt, status: { in: ["requested", "confirmed"] } }, select: { id: true, opportunityId: true } });
        if (existingSlot) throw new Error("booking_slot_unavailable");
        const created = await tx.booking.create({ data: { organizationName: parsed.data.organizationName, contactName: parsed.data.contactName, email: parsed.data.email, startsAt, timezone: parsed.data.timezone, notes: parsed.data.notes, source: "website", idempotencyKey, leadId, assessmentId, opportunityId }, select: { id: true } });
        if (opportunity.stage !== OpportunityStage.BOOKING_PENDING) {
          const pending = await tx.opportunity.updateMany({
            where: { id: opportunityId, stage: opportunity.stage },
            data: { stage: OpportunityStage.BOOKING_PENDING },
          });
          if (pending.count !== 1) throw new Error("booking_opportunity_transition_race");
          await tx.auditEvent.create({ data: { action: "opportunity.transitioned", resourceType: "opportunity", resourceId: opportunityId, requestId, metadata: { from: opportunity.stage, to: OpportunityStage.BOOKING_PENDING, source: "booking" } } });
        }
        const booked = await tx.opportunity.updateMany({
          where: { id: opportunityId, stage: OpportunityStage.BOOKING_PENDING },
          data: { stage: OpportunityStage.BOOKED, lastActivityAt: new Date(), nextAction: "Complete technical assessment", nextActionAt: new Date(startsAt.getTime() + 24 * 60 * 60 * 1000) },
        });
        if (booked.count !== 1) throw new Error("booking_opportunity_transition_race");
        await tx.auditEvent.create({ data: { action: "opportunity.transitioned", resourceType: "opportunity", resourceId: opportunityId, requestId, metadata: { from: OpportunityStage.BOOKING_PENDING, to: OpportunityStage.BOOKED, source: "booking" } } });
        await tx.auditEvent.create({ data: { action: "booking.created", resourceType: "booking", resourceId: created.id, requestId, metadata: { source: "website", timezone: parsed.data.timezone } } });
        return { id: created.id, duplicate: false, opportunityId };
      });
    } catch (error) {
      if (idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await db.booking.findUnique({ where: { idempotencyKey }, select: { id: true, opportunityId: true, organizationName: true, contactName: true, email: true, startsAt: true, timezone: true, notes: true } });
        if (!existing) throw error;
        if (!isSameBookingRequest(existing, { ...parsed.data, startsAt })) throw new Error("idempotency_key_reused");
        result = { id: existing.id, duplicate: true, opportunityId: existing.opportunityId };
      } else throw error;
    }
    if (!result.duplicate) { try { await recordGrowthEvent({ eventName: "booking_completed", source: "website", path: new URL(request.url).pathname, entityId: result.id, privacyClass: "PERSONAL" }); } catch (error) { console.error("growth_event_record_failed", { requestId, errorClass: error instanceof Error ? error.constructor.name : "unknown" }); } }
    return NextResponse.json({ status: "accepted", requestId, nextStep: "assessment_confirmation", duplicate: result.duplicate }, { status: 202, headers: { "cache-control": "no-store", "x-request-id": requestId, "x-ratelimit-remaining": String(limit.remaining) } });
  } catch (error) {
    if (error instanceof Error && error.message === "booking_slot_unavailable") return NextResponse.json({ error: "slot_unavailable", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    if (error instanceof Error && ["booking_already_exists", "booking_opportunity_missing", "booking_opportunity_transition_race", "idempotency_key_reused"].includes(error.message)) return NextResponse.json({ error: error.message, requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    if (error instanceof Error && error.message.startsWith("Invalid opportunity transition")) return NextResponse.json({ error: "opportunity_not_eligible_for_booking", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    console.error("booking_submission_failed", { requestId, errorClass: error instanceof Error ? error.constructor.name : "unknown" });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  }
}
