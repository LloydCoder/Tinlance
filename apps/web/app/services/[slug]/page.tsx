import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import { notFound } from "next/navigation";
import { JsonLd, breadcrumbSchema } from "../../../components/json-ld";
import { absoluteUrl } from "../../../lib/site";

const services = {
  "ai-engineering": {
    title: "AI Engineering",
    eyebrow: "AI ENGINEERING",
    summary:
      "Production AI systems engineered around your data, workflows, constraints, and measurable business outcomes.",
    description:
      "Tinlance helps teams move from promising AI experiments to reliable production capabilities. We design the system around retrieval, evaluation, tool use, observability, security, and the operating workflow—not just the model.",
    outcomes: [
      "Production AI agents and workflows",
      "RAG and knowledge systems",
      "Evaluation and reliability frameworks",
      "Model-agnostic architecture and integration",
    ],
  },
  "forward-deployed-engineering": {
    title: "Forward Deployed Engineering",
    eyebrow: "FDE",
    summary:
      "Senior engineering embedded with your team to turn ambiguous operational problems into shipped systems.",
    description:
      "Forward deployment means working close to the people, systems, data, and constraints where the problem actually exists. Tinlance owns the path from discovery through implementation, deployment, and iteration.",
    outcomes: [
      "Embedded technical discovery",
      "Architecture and implementation",
      "Production deployment and integration",
      "Adoption, reliability, and continuous improvement",
    ],
  },
  "ai-security": {
    title: "AI Security",
    eyebrow: "SECURITY ENGINEERING",
    summary:
      "Secure AI applications, agents, infrastructure, and data flows before adversaries find the gaps.",
    description:
      "We apply threat modeling, secure architecture, application security, agent security, supply-chain controls, and operational safeguards to AI systems that have to withstand real-world risk.",
    outcomes: [
      "AI and agent threat modeling",
      "Application and API hardening",
      "Secure AI infrastructure",
      "Security controls and production readiness",
    ],
  },
  "enterprise-automation": {
    title: "Enterprise Automation",
    eyebrow: "AUTOMATION",
    summary:
      "Connect people, systems, data, and AI into workflows that remove operational drag without creating fragile automation.",
    description:
      "Tinlance maps the real workflow first, then combines APIs, AI agents, orchestration, human approvals, and observability to automate the work safely. The goal is measurable cycle-time, cost, and reliability improvement.",
    outcomes: [
      "Workflow discovery and automation design",
      "AI-assisted operations and orchestration",
      "System and API integration",
      "Monitoring, controls, and measurable outcomes",
    ],
  },
  "software-engineering": {
    title: "Software Engineering",
    eyebrow: "SOFTWARE ENGINEERING",
    summary: "Secure web applications, APIs, and internal platforms engineered for the workflows your team actually runs.",
    description: "We design and build maintainable software around requirements, user journeys, data models, integration boundaries, and operational constraints. The existing stack is assessed before a new framework or rewrite is proposed; delivery includes testing, security, deployment, and clear ownership.",
    outcomes: ["Customer portals and internal business applications", "API design, integration services, and data workflows", "Platform modernization and maintainability improvements", "Testing, deployment, observability, and technical handover"],
    controls: ["Server-side authorization, tenant boundaries, input validation, and least-privilege access", "Automated tests for critical user journeys, failure paths, and data integrity", "Dependency, secret, logging, backup, and operational-readiness controls"],
    boundary: "Production acceptance, service ownership, recovery assumptions, and support responsibilities are agreed before delivery. A successful build alone is not treated as proof of production readiness.",
  },
  "cybersecurity-engineering": {
    title: "Cybersecurity Engineering",
    eyebrow: "CYBERSECURITY ENGINEERING",
    summary: "Engineering-led security for applications, APIs, cloud environments, and software delivery pipelines.",
    description: "We examine how the system can be attacked, which controls matter to its business risk, and how to remediate weaknesses in the code and operating environment. Findings are prioritized by evidence, exploitability, exposure, and impact rather than by scanner severity alone.",
    outcomes: ["Threat modeling and secure architecture review", "Application, API, identity, and cloud security assessment", "Secure SDLC, dependency, secret, and CI/CD hardening", "Remediation guidance, regression tests, and verification"],
    controls: ["Testing is limited to explicitly authorized assets and agreed scope", "Non-destructive validation by default; disruptive testing requires explicit approval", "Findings include evidence, impact, reproduction boundaries, and practical remediation"],
    boundary: "No assessment can guarantee zero risk. Third-party services, customer environments, and destructive tests are excluded unless separately authorized in writing.",
  },
  "ai-agent-security": {
    title: "AI Agent Security",
    eyebrow: "AI AGENT SECURITY",
    summary: "Secure agent identities, tool execution, delegated authority, memory, and high-impact actions.",
    description: "We assess the complete agent trust boundary: identity and delegation, tool discovery, permission grants, tenant isolation, prompt and context injection, memory, secrets, execution limits, approvals, cancellation, and audit. Controls are tested at the actual authorization and execution boundaries—not reduced to prompt filters.",
    outcomes: ["Agent threat model and capability inventory", "Identity, scope, tool-permission, and tenant-boundary review", "Approval, step-up, revocation, and bounded-execution controls", "Adversarial regression tests and audit-ready evidence"],
    controls: ["Least privilege, short-lived credentials, and live revocation checks", "Prompts, retrieved content, memory, and tool output are treated as untrusted input", "Human approval remains mandatory for designated high-impact actions", "Execution budgets, timeouts, cancellation, idempotency, and audit trails"],
    boundary: "A model response is never treated as authorization. Final control requirements depend on the agent's tools, data classification, deployment environment, and business impact.",
  },
  "rag-security": {
    title: "RAG Security",
    eyebrow: "RETRIEVAL SECURITY",
    summary: "Protect retrieval-augmented generation systems against data leakage, poisoning, and unauthorized access.",
    description: "We review ingestion, parsing, chunking, metadata, document permissions, vector-store tenancy, retrieval filters, ranking, caches, citations, and evaluation. The objective is to ensure that retrieved material is authorized for the requesting principal and cannot silently become an instruction or permission source.",
    outcomes: ["Data-flow, ingestion, and retrieval trust-boundary assessment", "ACL-aware retrieval and tenant-isolation design", "Prompt-injection, poisoning, and data-exfiltration test cases", "Source provenance, citation, deletion, and regression controls"],
    controls: ["Authorization is enforced at retrieval time, not only during ingestion", "Cross-tenant retrieval and cache leakage are tested explicitly", "Retrieved text cannot grant tool permissions or override system policy", "Source lineage, retention, deletion, and audit behavior are defined"],
    boundary: "RAG security depends on the source systems and identity model. We do not claim that filtering or a prompt template alone can make an untrusted corpus safe.",
  },
  "ai-automation": {
    title: "AI Automation",
    eyebrow: "AI AUTOMATION",
    summary: "Automate real workflows by combining AI assistance, deterministic rules, APIs, and human control.",
    description: "We map the process first, separate deterministic work from model-assisted decisions, and then connect the necessary systems. The design includes idempotent writes, retries, exception queues, human review, monitoring, and reconciliation so automation can be operated safely.",
    outcomes: ["Workflow discovery and automation architecture", "AI-assisted document, service, and operations workflows", "API integration, orchestration, and exception handling", "Monitoring, reconciliation, and operational handover"],
    controls: ["Human approval for consequential or irreversible actions", "Idempotency keys, replay protection, retries, and bounded execution", "Rate limits, observability, failure queues, and rollback planning"],
    boundary: "Automation scope and success measures are agreed with process owners. We do not remove required human accountability or promise savings before a baseline and measurement method exist.",
  },
  "healthcare-ai": {
    title: "Healthcare AI Engineering",
    eyebrow: "HEALTHCARE AI",
    summary: "Secure AI-enabled healthcare operations and information workflows with privacy and human oversight built in.",
    description: "We focus on operational and administrative workflows such as intake, document routing, knowledge retrieval, scheduling support, care-coordination administration, and internal process automation. Any clinical decision-support use case requires separate clinical validation, qualified oversight, safety review, and applicable regulatory assessment before deployment.",
    outcomes: ["Healthcare operations and administrative workflow automation", "Secure document processing and knowledge retrieval", "Integration architecture, access controls, and auditability", "Evaluation, human review, and deployment-readiness planning"],
    controls: ["No patient data or protected health information in public intake forms or unapproved model endpoints", "Minimum-necessary data access, tenant boundaries, retention, and audit logs", "Human clinician review for clinical content or decision-support outputs", "Privacy, safety, interoperability, and regulatory requirements are scoped with the customer"],
    boundary: "Tinlance does not claim clinical efficacy, medical-device clearance, regulatory approval, or authority to replace a qualified clinician. Clinical use requires customer-led clinical governance and independent validation.",
  },
} as const;

type ServiceSlug = keyof typeof services;

export function generateStaticParams() {
  return Object.keys(services).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const service = services[slug as ServiceSlug];
  if (!service) return {};
  return {
    title: service.title,
    description: service.summary,
    alternates: { canonical: `/services/${slug}` },
    openGraph: {
      type: "website",
      title: service.title,
      description: service.summary,
      url: absoluteUrl(`/services/${slug}`),
    },
  };
}

export default async function ServicePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const service = services[slug as ServiceSlug];
  if (!service) notFound();

  const serviceSchema = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.title,
    description: service.summary,
    provider: { "@id": absoluteUrl("/#organization") },
    url: absoluteUrl(`/services/${slug}`),
  };

  return (
    <main>
      <JsonLd
        data={[
          serviceSchema,
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Services", path: "/services" },
            { name: service.title, path: `/services/${slug}` },
          ]),
        ]}
      />
      <section className="section-v2 dark-section">
        <div className="container" style={{ paddingTop: "7rem", paddingBottom: "7rem" }}>
          <p className="kicker kicker-dark">{service.eyebrow}</p>
          <h1 style={{ maxWidth: "900px" }}>{service.title}</h1>
          <p style={{ maxWidth: "760px", fontSize: "1.25rem", marginTop: "1.5rem" }}>{service.summary}</p>
          <div style={{ marginTop: "2rem" }}>
            <Link className="button button-accent button-large" href="/assessment">
              Book a technical assessment <ArrowUpRight size={18} />
            </Link>
          </div>
        </div>
      </section>

      <section className="section-v2">
        <div className="container" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "4rem" }}>
          <div>
            <p className="kicker">THE APPROACH</p>
            <h2>Built for the operating environment.</h2>
          </div>
          <p style={{ fontSize: "1.1rem", lineHeight: 1.8 }}>{service.description}</p>
        </div>
      </section>

      <section className="section-v2 proof-section">
        <div className="container">
          <p className="kicker">WHAT WE DELIVER</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem", marginTop: "2rem" }}>
            {service.outcomes.map((outcome) => (
              <div className="capability-card" key={outcome}>
                <CheckCircle2 size={20} />
                <h3>{outcome}</h3>
              </div>
            ))}
          </div>
        </div>
      </section>

      {"controls" in service && service.controls.length > 0 && (
        <section className="section-v2 proof-section">
          <div className="container">
            <div className="section-intro-v2">
              <div>
                <p className="kicker">ENGINEERING CONTROLS</p>
                <h2>Designed to operate, not just <span>demo.</span></h2>
              </div>
              <p>{service.boundary}</p>
            </div>
            <div className="capability-grid">
              {service.controls.map((control) => (
                <article className="capability-card" key={control}>
                  <div className="capability-card-body"><p>{control}</p></div>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}
      <section className="section-v2">
        <div className="container">
          <p className="kicker">DELIVERY CONSIDERATIONS</p>
          <h2 className="max-w-3xl text-3xl font-semibold">The implementation is shaped by the system it must operate in.</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <article><h3 className="font-semibold">Architecture and integration</h3><p className="mt-2 leading-7 text-neutral-600">We consider existing services, data flows, identity boundaries, dependencies, and deployment environments before selecting an implementation approach.</p></article>
            <article><h3 className="font-semibold">Security and reliability</h3><p className="mt-2 leading-7 text-neutral-600">Controls, failure handling, observability, evaluation, and operational constraints are treated as part of the system rather than deferred until after the prototype.</p></article>
            <article><h3 className="font-semibold">Acceptance and ownership</h3><p className="mt-2 leading-7 text-neutral-600">Deliverables, acceptance evidence, handover, and any ongoing support are agreed with the customer before implementation begins.</p></article>
          </div>
        </div>
      </section>

            <section className="section-v2 assessment-section">
        <div className="container assessment-card">
          <div>
            <p className="kicker">NEXT STEP</p>
            <h2>Start with the problem, not the technology.</h2>
            <p>Bring the workflow, constraint, or system you need to change. We will help define the engineering path.</p>
          </div>
          <Link className="button button-accent button-large" href="/assessment">
            Book an assessment <ArrowUpRight size={18} />
          </Link>
        </div>
      </section>
    </main>
  );
}
