import { describe, expect, it } from "vitest";
import { assessmentSchema } from "@/lib/operations/contracts";
import { isSameAssessmentIntake } from "./assessment-idempotency";

const input = assessmentSchema.parse({
  organizationName: "Acme",
  contactName: "Ada Lovelace",
  email: "ada@example.com",
  country: "United Kingdom",
  capability: "FDE",
  problem: "A production workflow is failing.",
  desiredOutcome: "Improve reliability.",
  consent: true,
});

const existing = {
  problem: input.problem,
  workflow: input.workflow ?? null,
  currentArchitecture: input.currentArchitecture ?? null,
  constraints: input.constraints ?? null,
  desiredOutcome: input.desiredOutcome,
  urgency: input.urgency ?? null,
  stakeholders: input.stakeholders ?? null,
  existingSystems: input.existingSystems ?? null,
  securityRequirements: input.securityRequirements ?? null,
  businessImpact: input.businessImpact ?? null,
  lead: {
    organizationName: input.organizationName,
    contactName: input.contactName,
    email: input.email,
    country: input.country,
    service: input.capability,
    campaign: input.campaign ?? null,
    referral: input.referral ?? null,
    roleTitle: input.roleTitle ?? null,
    companySize: input.companySize ?? null,
    website: input.website ?? null,
    problemStatement: input.problem,
    desiredOutcome: input.desiredOutcome,
    urgency: input.urgency ?? null,
    budgetSignal: input.budgetSignal ?? null,
    timeline: input.timeline ?? null,
    technicalEnvironment: input.technicalEnvironment ?? null,
    securitySensitivity: input.securitySensitivity ?? null,
    consent: input.consent,
    notes: input.constraints ?? null,
  },
};

describe("assessment intake idempotency", () => {
  it("recognizes an exact retry", () => {
    expect(isSameAssessmentIntake(existing, input)).toBe(true);
  });

  it("rejects reuse of the same idempotency key for different payloads", () => {
    expect(isSameAssessmentIntake({ ...existing, problem: "A different problem." }, input)).toBe(false);
    expect(isSameAssessmentIntake({ ...existing, lead: { ...existing.lead, email: "other@example.com" } }, input)).toBe(false);
  });
});
