import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, BookOpen, Code2, FlaskConical, ShieldCheck } from "lucide-react";
import { JsonLd, breadcrumbSchema } from "../../components/json-ld";
import { socialImageUrl, socialImages } from "../../lib/metadata";

export const metadata: Metadata = {
  title: "Resources",
  description: "Published Tinlance engineering guides, AI security research, technical insights, API documentation and assessment resources.",
  alternates: { canonical: "/resources" },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Resources | Tinlance",
    description: "Published engineering guides, AI security research and technical documentation.",
    url: "/resources",
    type: "website",
    images: socialImages,
  },
  twitter: {
    card: "summary_large_image",
    title: "Resources | Tinlance",
    description: "Published engineering guides, AI security research and technical documentation.",
    images: [socialImageUrl],
  },
};

const resources = [
  {
    type: "GUIDES",
    title: "Engineering guides",
    description: "Practical guidance for production AI, secure delivery and forward-deployed engineering.",
    href: "/guides",
    action: "Explore guides",
    icon: BookOpen,
  },
  {
    type: "RESEARCH",
    title: "ThreatFade QUIC C2 research",
    description: "A documented historical experiment in behavioural analysis of encrypted command-and-control traffic, with its dataset limits stated.",
    href: "/research/threatfade-quic-c2-detection",
    action: "Read research",
    icon: FlaskConical,
  },
  {
    type: "ENGINEERING INSIGHT",
    title: "Building production AI systems",
    description: "Engineering considerations for moving AI systems from prototypes into governed production workflows.",
    href: "/insights/building-production-ai-systems",
    action: "Read insight",
    icon: Code2,
  },
  {
    type: "AI SECURITY",
    title: "Securing AI agents",
    description: "Threats and controls for agent identity, tool access, execution boundaries and operational oversight.",
    href: "/insights/securing-ai-agents",
    action: "Read insight",
    icon: ShieldCheck,
  },
  {
    type: "DOCUMENTATION",
    title: "API documentation",
    description: "The published API reference and machine-readable OpenAPI contract.",
    href: "/docs/api",
    action: "Open API docs",
    icon: Code2,
  },
  {
    type: "ASSESSMENT",
    title: "Technical assessment",
    description: "Start a structured conversation about your production AI, security or engineering requirements.",
    href: "/assessment",
    action: "Start assessment",
    icon: ShieldCheck,
  },
];

export default function ResourcesPage() {
  return (
    <main>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Resources", path: "/resources" },
        ])}
      />
      <section className="section-v2 dark-section">
        <div className="container" style={{ paddingTop: "7rem", paddingBottom: "6rem" }}>
          <p className="kicker kicker-dark">TINLANCE / RESOURCES</p>
          <h1 style={{ maxWidth: "980px" }}>Useful engineering material. No gated filler.</h1>
          <p style={{ maxWidth: "760px", fontSize: "1.2rem", marginTop: "1.5rem" }}>
            A curated index of material that is actually published: engineering guides, security research, technical insights, API documentation and the assessment workflow.
          </p>
          <div className="hero-signals" style={{ marginTop: "2rem", borderColor: "#29302c" }}>
            <span><BookOpen size={14} aria-hidden="true" /> Published guides</span>
            <span><FlaskConical size={14} aria-hidden="true" /> Research with limitations</span>
            <span><Code2 size={14} aria-hidden="true" /> Technical documentation</span>
          </div>
        </div>
      </section>

      <section className="section-v2">
        <div className="container">
          <div className="section-intro-v2">
            <div>
              <p className="kicker">01 / RESOURCE LIBRARY</p>
              <h2>Start with the <span>right material.</span></h2>
            </div>
            <p>Each item below opens a published page or working workflow. We do not advertise downloadable assets, newsletter subscriptions or gated reports that are not implemented.</p>
          </div>
          <div className="capability-grid">
            {resources.map((resource, index) => {
              const Icon = resource.icon;
              return (
                <article className="capability-card" key={resource.href}>
                  <span className="capability-index">RESOURCE / {String(index + 1).padStart(2, "0")} · {resource.type}</span>
                  <div className="capability-card-body">
                    <Icon size={22} aria-hidden="true" />
                    <h3>{resource.title}</h3>
                    <p>{resource.description}</p>
                    <Link className="text-link" href={resource.href}>
                      {resource.action} <ArrowUpRight size={16} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>
    </main>
  );
}
