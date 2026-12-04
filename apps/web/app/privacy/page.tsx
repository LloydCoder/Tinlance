import { LegacyInfoPage } from "../../components/legacy-info-page";

export const metadata = {
  title: "Privacy",
  description: "How Tinlance handles information submitted through its current website and application.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <LegacyInfoPage
      eyebrow="Legal"
      title="Privacy"
      description="This page describes the current application-level privacy boundary and is not a substitute for a signed data-processing agreement or legal advice."
      sections={[
        { title: "Information submitted to Tinlance", body: "The current commercial workflow can collect contact and organization information, assessment details, qualification inputs, booking information, proposal decisions, and onboarding information needed to provide the requested service." },
        { title: "How information is used", body: "Information is used to evaluate and respond to requests, qualify opportunities, schedule work, prepare and administer proposals and engagements, provide customer access, maintain audit/security records, and operate the service." },
        { title: "Security and access", body: "Access is controlled by authentication, authorization, tenant boundaries, server-side validation, audit logging, rate limiting, and other application security controls appropriate to the data and workflow." },
        { title: "Live chat", body: "When configured, the website displays a first-party launcher; the Chatwoot SDK is not loaded until you activate it. The live-chat widget is provided through the Chatwoot service configured by Tinlance. A conversation may include the messages you send, contact details you choose to provide, the page or referral context, and basic browser/device information used to operate and secure the conversation. Chat messages are processed to answer questions, route sales or support requests, and maintain the conversation. The applicable hosting region, retention, and service-provider terms depend on whether the configured Chatwoot instance is hosted by Chatwoot or self-hosted by Tinlance; contact Tinlance for the current deployment details." },
        { title: "AI-assisted chat", body: "If the Agent Bot is enabled, incoming chat messages may be processed by Tinlance’s public AI Sales Engineer and, where configured, an allowlisted model service to draft answers from approved public information. Requests for a person and questions the assistant cannot safely answer are routed to a human team member. Do not submit passwords, API keys, confidential source code, or sensitive customer data through public chat." },
        { title: "Retention and requests", body: "Retention depends on the purpose and contractual or legal requirements and the configured Chatwoot deployment. For privacy questions or requests concerning information submitted to Tinlance, use the contact route and provide enough context to identify the request." },
      ]}
      cta={{ label: "Contact Tinlance", href: "/contact" }}
    />
  );
}
