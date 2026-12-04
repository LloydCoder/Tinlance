import { NextResponse } from "next/server";
import { ProposalStatus, OpportunityStage } from "@prisma/client";
import { requirePrivileged } from "@/lib/auth/authorization";
import { proposalSendSchema } from "@/lib/operations/contracts";
import { createProposalToken } from "@/lib/commercial/security";
import { sendCommercialEmail } from "@/lib/commercial/notifications";
import { db } from "@/lib/db";
import { getRequestId } from "@/lib/security/request-id";
import { canonicalAppUrl } from "@/lib/commercial/urls";

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  const actor = await requirePrivileged();
  if (!actor) return NextResponse.json({ error: "forbidden", requestId }, { status: 403, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  try {
    const raw = await request.json().catch(() => undefined);
    if (raw === undefined) return NextResponse.json({ error: "invalid_json", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    const parsed = proposalSendSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: "invalid_request", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    const proposal = await db.proposal.findUnique({ where: { id: parsed.data.proposalId }, include: { lead: true } });
    if (!proposal) return NextResponse.json({ error: "proposal_not_found", requestId }, { status: 404, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    if (proposal.status !== ProposalStatus.DRAFT && proposal.status !== ProposalStatus.INTERNAL_REVIEW && proposal.status !== ProposalStatus.VIEWED) return NextResponse.json({ error: "proposal_not_sendable", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    if (proposal.expiresAt && proposal.expiresAt <= new Date()) return NextResponse.json({ error: "proposal_expired", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    const { token, hash } = createProposalToken();
    const link = canonicalAppUrl(`/proposal/${token}`);
    await db.$transaction(async (tx) => {
      const result = await tx.proposal.updateMany({ where: { id: proposal.id, currentVersion: proposal.currentVersion, status: { in: [ProposalStatus.DRAFT, ProposalStatus.INTERNAL_REVIEW, ProposalStatus.VIEWED] }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, data: { status: ProposalStatus.SENT, sentAt: new Date(), publicTokenHash: hash } });
      if (result.count !== 1) throw new Error("proposal_send_race");
      if (proposal.opportunityId) await tx.opportunity.update({ where: { id: proposal.opportunityId }, data: { stage: OpportunityStage.PROPOSAL_SENT, lastActivityAt: new Date(), nextAction: "Follow up on proposal", nextActionAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) } });
      await tx.auditEvent.create({ data: { organizationId: proposal.organizationId, actorUserId: actor.userId, action: "proposal.sent", resourceType: "proposal", resourceId: proposal.id, requestId, metadata: { version: proposal.currentVersion } } });
    });
    const email = await sendCommercialEmail({ action: "proposal.sent", resourceId: proposal.id, to: proposal.lead.email, subject: `Tinlance proposal ${proposal.proposalNumber}`, html: `<p>Your Tinlance proposal <strong>${proposal.proposalNumber}</strong> is ready.</p><p><a href="${link}">View proposal</a></p>`, requestId, organizationId: proposal.organizationId }).catch((error) => { console.error("proposal_notification_failed", { requestId, error }); return { sent: false, duplicate: false, configured: false }; });
    return NextResponse.json({ status: "sent", requestId, proposalId: proposal.id, proposalUrl: link, notification: email }, { status: 200, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) { if (error instanceof Error && error.message === "proposal_send_race") return NextResponse.json({ error: "proposal_state_changed", requestId }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": requestId } }); console.error("proposal_send_failed", { requestId, error }); return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "cache-control": "no-store", "x-request-id": requestId } }); }
}
