import type { Assessment } from "@/lib/operations/contracts";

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
