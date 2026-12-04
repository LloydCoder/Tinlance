import { Prisma, OpportunityStage, QualificationStatus } from "@prisma/client";
import { assessmentSchema, type Assessment } from "@/lib/operations/contracts";
import { qualifyAssessment } from "@/lib/commercial/qualification";
import { db } from "@/lib/db";
import { recordGrowthEvent } from "@/lib/growth/events";

export type AssessmentIntakeResult = { leadId: string; assessmentId: string; opportunityId: string; duplicate: boolean; qualification: ReturnType<typeof qualifyAssessment> };

function domainFromWebsite(website?: string) {
  if (!website) return null;
  try { return new URL(website).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}

type ExistingAssessmentIntake = {
  problem: string;
  workflow: string | null;
  currentArchitecture: string | null;
  constraints: string | null;
  desiredOutcome: string;
  urgency: string | null;
  stakeholders: string | null;
  existingSystems: string | null;
  securityRequirements: string | null;
  businessImpact: string | null;
  lead: {
    organizationName: string;
    contactName: string;
    email: string;
    country: string;
    service: string;
    campaign: string | null;
    referral: string | null;
    roleTitle: string | null;
    companySize: string | null;
    website: string | null;
    problemStatement: string | null;
    desiredOutcome: string | null;
    urgency: string | null;
    budgetSignal: string | null;
    timeline: string | null;
    technicalEnvironment: string | null;
    securitySensitivity: string | null;
    consent: boolean;
    notes: string | null;
  };
};

const normalized = (value: string | null | undefined) => value?.trim() || null;

export function isSameAssessmentIntake(existing: ExistingAssessmentIntake, input: Assessment) {
  return existing.problem === input.problem &&
    normalized(existing.workflow) === normalized(input.workflow) &&
    normalized(existing.currentArchitecture) === normalized(input.currentArchitecture) &&
    normalized(existing.constraints) === normalized(input.constraints) &&
    existing.desiredOutcome === input.desiredOutcome &&
    normalized(existing.urgency) === normalized(input.urgency) &&
    normalized(existing.stakeholders) === normalized(input.stakeholders) &&
    normalized(existing.existingSystems) === normalized(input.existingSystems) &&
    normalized(existing.securityRequirements) === normalized(input.securityRequirements) &&
    normalized(existing.businessImpact) === normalized(input.businessImpact) &&
    existing.lead.organizationName === input.organizationName &&
    existing.lead.contactName === input.contactName &&
    existing.lead.email.trim().toLowerCase() === input.email.trim().toLowerCase() &&
    existing.lead.country === input.country &&
    existing.lead.service === input.capability &&
    normalized(existing.lead.campaign) === normalized(input.campaign) &&
    normalized(existing.lead.referral) === normalized(input.referral) &&
    normalized(existing.lead.roleTitle) === normalized(input.roleTitle) &&
    normalized(existing.lead.companySize) === normalized(input.companySize) &&
    normalized(existing.lead.website)?.toLowerCase() === normalized(input.website)?.toLowerCase() &&
    existing.lead.problemStatement === input.problem &&
    existing.lead.desiredOutcome === input.desiredOutcome &&
    normalized(existing.lead.urgency) === normalized(input.urgency) &&
    normalized(existing.lead.budgetSignal) === normalized(input.budgetSignal) &&
    normalized(existing.lead.timeline) === normalized(input.timeline) &&
    normalized(existing.lead.technicalEnvironment) === normalized(input.technicalEnvironment) &&
    normalized(existing.lead.securitySensitivity) === normalized(input.securitySensitivity) &&
    existing.lead.consent === input.consent &&
    normalized(existing.lead.notes) === normalized(input.constraints);
}

export async function processAssessmentIntake(input: Assessment, requestId: string, idempotencyKey: string): Promise<AssessmentIntakeResult> {
  const qualification = qualifyAssessment({ problem: input.problem, workflow: input.workflow ?? null, currentArchitecture: input.currentArchitecture ?? null, constraints: input.constraints ?? null, desiredOutcome: input.desiredOutcome, urgency: input.urgency ?? null, stakeholders: input.stakeholders ?? null, existingSystems: input.existingSystems ?? null, securityRequirements: input.securityRequirements ?? null, businessImpact: input.businessImpact ?? null, budgetSignal: input.budgetSignal ?? null, companySize: input.companySize ?? null, roleTitle: input.roleTitle ?? null, technicalEnvironment: input.technicalEnvironment ?? null, securitySensitivity: input.securitySensitivity ?? null });
  const domain = domainFromWebsite(input.website);
  const nextActionAt = new Date(Date.now() + (qualification.status === "QUALIFIED" ? 24 : 72) * 60 * 60 * 1000);
  const opportunityStage = qualification.status === "QUALIFIED" ? OpportunityStage.QUALIFIED : OpportunityStage.DISQUALIFIED;
  let result: { leadId: string; assessmentId: string; opportunityId: string; duplicate: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const existing = await tx.assessment.findUnique({ where: { idempotencyKey }, select: {
        id: true, leadId: true,
        problem: true, workflow: true, currentArchitecture: true, constraints: true,
        desiredOutcome: true, urgency: true, stakeholders: true, existingSystems: true,
        securityRequirements: true, businessImpact: true,
        lead: { select: {
          organizationName: true, contactName: true, email: true, country: true, service: true,
          campaign: true, referral: true, roleTitle: true, companySize: true, website: true,
          problemStatement: true, desiredOutcome: true, urgency: true, budgetSignal: true,
          timeline: true, technicalEnvironment: true, securitySensitivity: true, consent: true, notes: true,
        } },
        opportunity: { select: { id: true } },
      } });
      if (existing?.opportunity) {
        if (!isSameAssessmentIntake(existing, input)) throw new Error("idempotency_key_reused");
        return { leadId: existing.leadId, assessmentId: existing.id, opportunityId: existing.opportunity.id, duplicate: true };
      }
      const lead = await tx.lead.create({ data: { organizationName: input.organizationName, contactName: input.contactName, email: input.email, country: input.country, service: input.capability, source: "website", campaign: input.campaign, referral: input.referral, roleTitle: input.roleTitle, companySize: input.companySize, website: input.website || null, problemStatement: input.problem, desiredOutcome: input.desiredOutcome, urgency: input.urgency, budgetSignal: input.budgetSignal, timeline: input.timeline, technicalEnvironment: input.technicalEnvironment, securitySensitivity: input.securitySensitivity, qualificationScore: qualification.score, qualificationStatus: qualification.status as QualificationStatus, nextAction: qualification.nextAction, nextActionAt, consent: input.consent, notes: input.constraints, idempotencyKey }, select: { id: true } });
      const assessment = await tx.assessment.create({ data: { leadId: lead.id, problem: input.problem, workflow: input.workflow, currentArchitecture: input.currentArchitecture, constraints: input.constraints, desiredOutcome: input.desiredOutcome, urgency: input.urgency, stakeholders: input.stakeholders, existingSystems: input.existingSystems, securityRequirements: input.securityRequirements, businessImpact: input.businessImpact, idempotencyKey }, select: { id: true } });
      const opportunity = await tx.opportunity.create({ data: { leadId: lead.id, assessmentId: assessment.id, stage: opportunityStage, currency: "USD", nextAction: qualification.nextAction, nextActionAt, lastActivityAt: new Date() }, select: { id: true } });
      await tx.auditEvent.createMany({ data: [
        { action: "lead.created", resourceType: "lead", resourceId: lead.id, requestId, metadata: { source: "website", domain } },
        { action: "assessment.created", resourceType: "assessment", resourceId: assessment.id, requestId, metadata: { qualificationStatus: qualification.status } },
        { action: "lead.qualified", resourceType: "opportunity", resourceId: opportunity.id, requestId, metadata: { status: qualification.status, missing: qualification.missing } },
      ] });
      return { leadId: lead.id, assessmentId: assessment.id, opportunityId: opportunity.id, duplicate: false };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.assessment.findUnique({ where: { idempotencyKey }, select: {
        id: true, leadId: true,
        problem: true, workflow: true, currentArchitecture: true, constraints: true,
        desiredOutcome: true, urgency: true, stakeholders: true, existingSystems: true,
        securityRequirements: true, businessImpact: true,
        lead: { select: {
          organizationName: true, contactName: true, email: true, country: true, service: true,
          campaign: true, referral: true, roleTitle: true, companySize: true, website: true,
          problemStatement: true, desiredOutcome: true, urgency: true, budgetSignal: true,
          timeline: true, technicalEnvironment: true, securitySensitivity: true, consent: true, notes: true,
        } },
        opportunity: { select: { id: true } },
      } });
      if (existing?.opportunity) {
        if (!isSameAssessmentIntake(existing, input)) throw new Error("idempotency_key_reused");
        result = { leadId: existing.leadId, assessmentId: existing.id, opportunityId: existing.opportunity.id, duplicate: true };
      } else throw error;
    } else throw error;
  }
  if (!result.duplicate) {
    await Promise.allSettled([
      recordGrowthEvent({ eventName: "assessment_completed", source: "website", path: "/assessment", entityId: result.assessmentId, privacyClass: "INTERNAL", properties: { outcome: qualification.status } }),
      qualification.status === "QUALIFIED" ? recordGrowthEvent({ eventName: "lead_qualified", source: "website", path: "/assessment", entityId: result.leadId, privacyClass: "INTERNAL", properties: { outcome: "qualified" } }) : Promise.resolve(),
      recordGrowthEvent({ eventName: "opportunity_created", source: "website", path: "/assessment", entityId: result.opportunityId, privacyClass: "INTERNAL", properties: { stage: opportunityStage } }),
    ]);
  }
  return { ...result, qualification };
}

export function parseAssessmentInput(raw: unknown) { return assessmentSchema.safeParse(raw); }
