import { NextResponse } from "next/server";
import { researchItems, SITE_URL } from "../../lib/authority";
import { insights, services } from "../../lib/content";

export function GET() {
  const lines = [
    "# Tinlance",
    "",
    "> Optional machine-readable orientation aid. This file is not a ranking mechanism and is not a substitute for crawlable HTML, canonical URLs, sitemap, or robots.txt.",
    "",
    "## Entity",
    "- Name: Tinlance",
    `- Website: ${SITE_URL}`,
    "- Positioning: Production-oriented AI engineering, Forward-Deployed Engineering, AI security, and enterprise automation.",
    "",
    "## Services",
    ...services.map((service) => `- ${service.name}: ${SITE_URL}/services/${service.slug}`),
    "",
    "## Research",
    ...researchItems.map((item) => `- ${item.title}: ${SITE_URL}${item.canonicalPath}`),
    "",
    "## Insights",
    ...insights.map((item) => `- ${item.title}: ${SITE_URL}/insights/${item.slug}`),
    "",
    "## Agent-as-a-Service",
    `- Governed agent services and assessment-led AaaS catalog: ${SITE_URL}/agent-as-a-service`,
    "- Offers require technical assessment, tenant-scoped entitlements, policy checks, and explicit approval for consequential actions.",
    "",
    "## Engagement",
    `- Technical assessment: ${SITE_URL}/assessment`,
    `- Contact: ${SITE_URL}/contact`,
    "",
    "## Resources",
    `- Resource library: ${SITE_URL}/resources`,
    "",
    "## Trust and disclosure",
    `- Trust Center: ${SITE_URL}/trust-center`,
    `- Vulnerability Disclosure: ${SITE_URL}/vulnerability-disclosure`,
    "",
    "## Authority boundary",
    "- FDE Mastery remains the methodology and execution-platform authority for FDE capabilities.",
    "- Tinlance is the public commercial and customer-facing authority layer.",
    "- Historical ThreatFade experiment results are explicitly scoped as historical MVP evidence, not universal production guarantees.",
  ];

  return new NextResponse(`${lines.join("\\n")}\\n`, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
