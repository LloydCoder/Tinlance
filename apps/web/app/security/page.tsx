import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, LockKeyhole, ShieldCheck } from "lucide-react";
import { JsonLd, breadcrumbSchema } from "../../components/json-ld";
import { EvidenceStatusBadge } from "../../components/evidence-status";
import { evidenceRecords } from "../../lib/evidence/taxonomy";
import { socialImageUrl, socialImages } from "../../lib/metadata";

export const metadata: Metadata = {
  title: "Security Engineering",
  description: "How Tinlance engineers identity, authorization, policy, risk, evaluation, auditability and secure AI execution into its platform.",
  alternates: { canonical: "/security" },
  openGraph: { title: "Security Engineering | Tinlance", description: "The engineering controls behind Tinlance AI and FDE systems.", url: "/security", type: "website", images: socialImages },
  twitter: { card: "summary_large_image", title: "Security Engineering | Tinlance", description: "Identity, policy, risk, evaluation and auditability for governed AI execution.", images: [socialImageUrl] },
};

const controls = [["Identity & access", "Better Auth provides the application identity boundary. Organization membership, roles and permissions are enforced server-side rather than by UI state."], ["Tenant isolation", "Customer-owned resources are scoped to an organization boundary. The platform uses tenant-aware authorization and PostgreSQL persistence as a backstop."], ["Policy & risk", "M7 provides a deterministic authorization and risk boundary around sensitive AI actions, with fail-closed behavior and explicit approval or step-up requirements."], ["Agent execution", "M9 keeps identity-bound agent execution bounded. Agent capabilities, memory, cancellation, approvals and runtime evidence remain controlled rather than implicit model authority."], ["MCP & tools", "M6 is the MCP/tool boundary. Tool use is mediated by authorization and policy rather than exposing unrestricted model-to-system access."], ["Evaluation", "M8 provides evaluation and regression controls for AI behavior. Evaluation is an assurance mechanism, not a claim that an AI system is universally safe or accurate."]];

export default function SecurityPage() {
  const ciEvidence = evidenceRecords.tinlanceCi;
  return (
    <main>
      <JsonLd data={breadcrumbSchema([{ name: "Home", path: "/" }, { name: "Security", path: "/security" }])} />
      <section className="section-v2 dark-section"><div className="container" style={{ paddingTop: "7rem", paddingBottom: "6rem" }}><p className="kicker kicker-dark">TINLANCE / SECURITY ENGINEERING</p><h1 style={{ maxWidth: "980px" }}>Security is a control path, not a checklist.</h1><p style={{ maxWidth: "760px", fontSize: "1.2rem", marginTop: "1.5rem" }}>Tinlance treats identity, tenant context, authorization, policy, risk, approval, execution, output controls and audit evidence as part of the AI engineering path.</p><div className="hero-signals" style={{ marginTop: "2rem", borderColor: "#29302c" }}><span><LockKeyhole size={14} aria-hidden="true" /> Server-side authorization</span><span><ShieldCheck size={14} aria-hidden="true" /> Fail-closed security boundaries</span><span><CheckCircle2 size={14} aria-hidden="true" /> Evidence-aware verification</span></div></div></section>
      <section className="section-v2"><div className="container"><div className="section-intro-v2"><div><p className="kicker">01 / SECURITY ARCHITECTURE</p><h2>Identity → policy → <span>controlled action.</span></h2></div><p>Model output, memory, tool output and external inputs are treated as untrusted. Authorization remains a server-side decision.</p></div><div className="proof-feature"><div className="proof-feature-main"><p className="kicker">CONTROL PATH</p><h3>Identity → Tenant → Principal → Permission → Policy → Risk → Approval → Execution → Output → Audit</h3><p>This is the control sequence documented for the M7 security gateway. M9 executes within it; M6 remains the MCP/tool boundary; M8 remains the evaluation authority.</p></div><div className="proof-metrics"><div><strong>M7</strong><span>Security control plane</span></div><div><strong>M6</strong><span>MCP / tool boundary</span></div><div><strong>M8</strong><span>Evaluation authority</span></div></div></div></div></section>
      <section className="section-v2 proof-section"><div className="container"><p className="kicker">02 / ENGINEERING CONTROLS</p><div className="capability-grid">{controls.map(([title, text]) => <article className="capability-card" key={title}><span className="capability-index">CONTROL</span><div className="capability-card-body"><h3>{title}</h3><p>{text}</p></div></article>)}</div></div></section>
      <section className="section-v2"><div className="container"><div className="section-intro-v2 compact"><div><p className="kicker">03 / VERIFICATION</p><h2>Evidence has a <span>status.</span></h2></div><p>Security language distinguishes implementation, testing, external validation and assurance. A green CI run is not customer production evidence.</p></div><div className="capability-grid"><article className="capability-card"><div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}><EvidenceStatusBadge status="IMPLEMENTED" /><EvidenceStatusBadge status="TESTED" /></div><div className="capability-card-body"><h3>Current controls</h3><p>Identity, tenant authorization, M6/M7/M8/M9 boundaries and audit-oriented controls are represented in the current repository.</p></div></article><article className="capability-card"><EvidenceStatusBadge status={ciEvidence.status} /><div className="capability-card-body"><h3>Repository verification</h3><p>{ciEvidence.methodology}</p><p style={{ marginTop: "1rem" }}>{ciEvidence.limitations}</p></div></article><article className="capability-card"><span className="capability-index">NOT CLAIMED</span><div className="capability-card-body"><h3>External assurance</h3><p>Certification, regulatory approval, customer deployment and independent security assurance are not inferred from repository controls.</p></div></article></div><div className="assessment-card" style={{ marginTop: "4rem" }}><div><p className="kicker">TECHNICAL ASSESSMENT</p><h2>Bring your AI system into the <span>control path.</span></h2><p>Use a technical assessment to examine architecture, data boundaries, tool access, security controls and delivery constraints in your environment.</p></div><Link className="button button-accent button-large" href="/assessment">Start an assessment <ArrowUpRight size={18} aria-hidden="true" /></Link></div></div></section>

      <section className="section-v2">
        <div className="container">
          <div className="section-intro-v2 compact">
            <div>
              <p className="kicker">04 / TRUST AND DISCLOSURE</p>
              <h2>Review the <span>evidence.</span></h2>
            </div>
            <p>For assurance boundaries, privacy information or responsible security reporting, use the dedicated policy pages.</p>
          </div>
          <div className="capability-grid">
            <article className="capability-card">
              <div className="capability-card-body">
                <h3>Trust Center</h3>
                <p>Current controls, evidence status and assurance boundaries.</p>
                <Link className="text-link" href="/trust-center">Open Trust Center <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
            <article className="capability-card">
              <div className="capability-card-body">
                <h3>Vulnerability Disclosure</h3>
                <p>Authorized scope, safe testing expectations and reporting instructions.</p>
                <Link className="text-link" href="/vulnerability-disclosure">Read disclosure policy <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
          </div>
        </div>
      </section>
    </main>
  );
}
