import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, LockKeyhole, ShieldCheck } from "lucide-react";
import { JsonLd, breadcrumbSchema } from "../../components/json-ld";
import { EvidenceStatusBadge } from "../../components/evidence-status";
import { evidenceRecords } from "../../lib/evidence/taxonomy";
import { socialImageUrl, socialImages } from "../../lib/metadata";

export const metadata: Metadata = {
  title: "Trust Center",
  description: "Tinlance security, privacy, governance and assurance information, with explicit evidence status and clear assurance boundaries.",
  alternates: { canonical: "/trust-center" },
  openGraph: {
    title: "Trust Center | Tinlance",
    description: "Security, privacy, governance and assurance information for Tinlance.",
    url: "/trust-center",
    type: "website",
    images: socialImages,
  },
  twitter: {
    card: "summary_large_image",
    title: "Trust Center | Tinlance",
    description: "Security, privacy, governance and assurance information for Tinlance.",
    images: [socialImageUrl],
  },
};

const controls = [
  {
    title: "Identity and access",
    text: "Better Auth is the application identity authority. Session, organization membership, role and permission checks are enforced server-side rather than delegated to client-side state.",
  },
  {
    title: "Tenant isolation",
    text: "Customer-owned resources are resolved within an organization context. Authorization tests exercise cross-tenant boundaries, and database relationships preserve the owning organization.",
  },
  {
    title: "Agent and tool governance",
    text: "The MCP/tool boundary checks persisted agent identity, client grants, tool permissions, tenant context, policy decisions and approval state before execution. Human approval remains required for designated high-impact actions.",
  },
  {
    title: "Policy and risk",
    text: "The security gateway evaluates risk and policy decisions. Deny, approval and step-up outcomes are treated as enforcement decisions; agent execution fails closed when a human step-up cannot be satisfied.",
  },
  {
    title: "Evaluation and runtime",
    text: "Evaluation and runtime controls provide regression checks, bounded execution, cancellation and audit evidence. These controls reduce risk; they do not establish that an AI system is universally safe or accurate.",
  },
  {
    title: "Data handling",
    text: "Customer information is handled through the application’s authenticated workflows and organization boundaries. The Privacy Policy is the authoritative public description of personal-data handling.",
  },
];

export default function TrustCenterPage() {
  const ciEvidence = evidenceRecords.tinlanceCi;

  return (
    <main>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Trust Center", path: "/trust-center" },
        ])}
      />
      <section className="section-v2 dark-section">
        <div className="container" style={{ paddingTop: "7rem", paddingBottom: "6rem" }}>
          <p className="kicker kicker-dark">TINLANCE / TRUST CENTER</p>
          <h1 style={{ maxWidth: "980px" }}>Evidence before assurance claims.</h1>
          <p style={{ maxWidth: "760px", fontSize: "1.2rem", marginTop: "1.5rem" }}>
            This page describes the security controls and verification boundaries represented by the current Tinlance platform. We distinguish implemented controls, tested behavior and independent assurance instead of treating them as interchangeable.
          </p>
          <div className="hero-signals" style={{ marginTop: "2rem", borderColor: "#29302c" }}>
            <span><LockKeyhole size={14} aria-hidden="true" /> Server-side authorization</span>
            <span><ShieldCheck size={14} aria-hidden="true" /> Governed agent execution</span>
            <span><CheckCircle2 size={14} aria-hidden="true" /> Explicit evidence status</span>
          </div>
        </div>
      </section>

      <section className="section-v2">
        <div className="container">
          <div className="section-intro-v2">
            <div>
              <p className="kicker">01 / CONTROL SURFACE</p>
              <h2>How trust is <span>engineered.</span></h2>
            </div>
            <p>Identity, tenant context, policy, approval, execution and audit are treated as one control path. External systems and model outputs are not granted implicit authority.</p>
          </div>
          <div className="capability-grid">
            {controls.map((control, index) => (
              <article className="capability-card" key={control.title}>
                <span className="capability-index">CONTROL / {String(index + 1).padStart(2, "0")}</span>
                <div className="capability-card-body">
                  <h3>{control.title}</h3>
                  <p>{control.text}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section-v2 proof-section">
        <div className="container">
          <div className="section-intro-v2 compact">
            <div>
              <p className="kicker">02 / EVIDENCE STATUS</p>
              <h2>Verification has <span>boundaries.</span></h2>
            </div>
            <p>Repository tests and CI results are evidence about a specific commit. They are not a substitute for independent certification, customer-environment validation or a production security assessment.</p>
          </div>
          <div className="capability-grid">
            <article className="capability-card">
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                <EvidenceStatusBadge status="IMPLEMENTED" />
                <EvidenceStatusBadge status="TESTED" />
              </div>
              <div className="capability-card-body">
                <h3>Platform controls</h3>
                <p>Identity, tenant authorization, MCP/tool boundaries, policy enforcement, evaluation and runtime controls are represented in the current application and test suites.</p>
              </div>
            </article>
            <article className="capability-card">
              <EvidenceStatusBadge status={ciEvidence.status} />
              <div className="capability-card-body">
                <h3>Repository verification</h3>
                <p>{ciEvidence.methodology}</p>
                <p style={{ marginTop: "1rem" }}>{ciEvidence.limitations}</p>
              </div>
            </article>
            <article className="capability-card">
              <span className="capability-index">NOT CLAIMED</span>
              <div className="capability-card-body">
                <h3>Independent assurance</h3>
                <p>This page does not represent Tinlance as SOC 2 or ISO 27001 certified and does not claim an independent penetration-test attestation. Any future external assurance will be described only after it is verified.</p>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="section-v2">
        <div className="container">
          <div className="section-intro-v2 compact">
            <div>
              <p className="kicker">03 / TRUST RESOURCES</p>
              <h2>Find the right <span>detail.</span></h2>
            </div>
            <p>Use the source page for the question you need answered. We do not publish unverified data-residency, subprocessor or certification claims here.</p>
          </div>
          <div className="capability-grid">
            <article className="capability-card">
              <div className="capability-card-body">
                <h3>Security engineering</h3>
                <p>Review the architecture, policy and verification controls.</p>
                <Link className="text-link" href="/security">Read security engineering <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
            <article className="capability-card">
              <div className="capability-card-body">
                <h3>Privacy</h3>
                <p>Read the public description of personal-data handling.</p>
                <Link className="text-link" href="/privacy">Read the Privacy Policy <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
            <article className="capability-card">
              <div className="capability-card-body">
                <h3>Vulnerability disclosure</h3>
                <p>Review scope, testing rules and the reporting process.</p>
                <Link className="text-link" href="/vulnerability-disclosure">Read the disclosure policy <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
          </div>
          <div className="assessment-card" style={{ marginTop: "4rem" }}>
            <div>
              <p className="kicker">QUESTIONS ABOUT TRUST</p>
              <h2>Ask for the evidence that <span>matters.</span></h2>
              <p>For security, privacy or procurement questions, contact Tinlance with the system, control or document you need reviewed.</p>
            </div>
            <Link className="button button-accent button-large" href="/contact">Contact Tinlance <ArrowUpRight size={18} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>
    </main>
  );
}
