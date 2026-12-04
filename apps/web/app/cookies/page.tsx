import { LegacyInfoPage } from "../../components/legacy-info-page";

export const metadata = {
  title: "Cookies",
  description: "Information about cookies and browser storage used by the Tinlance application.",
  alternates: { canonical: "/cookies" },
};

export default function CookiesPage() {
  return (
    <LegacyInfoPage
      eyebrow="Legal"
      title="Cookies and browser storage"
      description="Tinlance uses browser storage and cookies only where required for application operation, security, authentication, or explicitly enabled measurement."
      sections={[
        { title: "Essential state", body: "Authentication and application functionality may require secure cookies or browser storage. These mechanisms are part of the application security boundary and are not optional for protected workflows." },
        { title: "Operational measurement", body: "The application may use Vercel-provided operational or performance measurement. This page does not assert any additional advertising or cross-site tracking system that is not present in the current application configuration." },
        { title: "Live chat widget", body: "When live chat is configured, the Chatwoot SDK loads from the Chatwoot origin configured by Tinlance only after you activate the first-party chat launcher. It may use browser storage or cookies to maintain the visitor session and conversation. The widget is not loaded unless its public configuration is present and you activate the launcher. Chat is optional; you can avoid loading it by not activating the chat launcher. Blocking the Chatwoot origin may prevent the widget from working." },
        { title: "Third-party content", body: "Third-party services may use their own storage and connection mechanisms. Their processing is subject to the applicable service configuration and terms." },
      ]}
      cta={{ label: "Read privacy information", href: "/privacy" }}
    />
  );
}
