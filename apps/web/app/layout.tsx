import type { Metadata } from "next";
import { headers } from "next/headers";
import { JsonLd, organizationSchema, websiteSchema } from "../components/json-ld";
import { GrowthTracker } from "../components/growth-tracker";
import { ChatwootWidget } from "../components/chatwoot-widget";
import { SiteFooter } from "../components/site-footer";
import { SiteHeader } from "../components/site-header";
import { absoluteUrl, canonicalPathFromPathname, getSiteUrl, isVercelPreview } from "../lib/site";
import "../components/architecture-map.css";
import "../components/mobile-nav.css";
import "../components/public-quality.css";
import "./globals.css";

const siteUrl = getSiteUrl();
const previewRobots: Metadata["robots"] = isVercelPreview() ? { index: false, follow: false } : { index: true, follow: true };

const baseMetadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: "Tinlance — AI Engineering & Forward-Deployed Engineering", template: "%s | Tinlance" },
  description: "Production-oriented AI engineering, AI security, Forward-Deployed Engineering, and enterprise automation for organizations building and securing intelligent systems.",
  applicationName: "Tinlance",
  robots: previewRobots,
  icons: { icon: "/icon.svg" },
  openGraph: {
    title: "Tinlance — AI Engineering & Forward-Deployed Engineering",
    description: "Production-oriented AI engineering, AI security, Forward-Deployed Engineering, and enterprise automation.",
    type: "website",
    url: siteUrl,
    siteName: "Tinlance",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tinlance — AI Engineering and Forward-Deployed Engineering" }],
  },
  twitter: { card: "summary_large_image", title: "Tinlance — AI Engineering & Forward-Deployed Engineering", description: "Production-oriented AI engineering, AI security, Forward-Deployed Engineering, and enterprise automation.", images: ["/twitter-image"] },
};

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const canonical = canonicalPathFromPathname(requestHeaders.get("x-pathname"));
  return {
    ...baseMetadata,
    openGraph: {
      ...baseMetadata.openGraph,
      url: canonical ? absoluteUrl(canonical) : siteUrl,
    },
    ...(canonical ? { alternates: { canonical } } : {}),
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce");
  const pathname = requestHeaders.get("x-pathname") ?? "";
  const sensitiveSurface = canonicalPathFromPathname(pathname) === null || pathname.startsWith("/payment/callback");
  return (
    <html lang="en">
      <body>
        <JsonLd data={[organizationSchema, websiteSchema]} nonce={nonce} />
        <GrowthTracker />
        <SiteHeader />
        <div id="main-content" tabIndex={-1}>{children}</div>
        <SiteFooter />
        {!sensitiveSurface && <ChatwootWidget />}
      </body>
    </html>
  );
}
