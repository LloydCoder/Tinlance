import type { MetadataRoute } from "next";
import { caseStudies, researchItems } from "../lib/authority";
import { insights, services } from "../lib/content";
import { absoluteUrl } from "../lib/site";

const staticRoutes = [
  "/",
  "/services",
  ...services.map((service) => `/services/${service.slug}`),
  "/work",
  "/threatfade",
  "/products",
  "/agent-as-a-service",
  "/fde-mastery",
  "/engineering",
  "/engineering/fdse",
  "/security",
  "/trust-center",
  "/vulnerability-disclosure",
  "/industries",
  "/research",
  ...(caseStudies.length > 0 ? ["/case-studies"] : []),
  ...caseStudies.map((item) => item.canonicalPath),
  "/guides",
  "/resources",
  "/documentation",
  "/docs/api",
  "/assessment",
  "/sales-engineer",
  "/insights",
  "/about",
  "/contact",
  "/pricing",
  "/faq",
  "/partners",
  "/privacy",
  "/terms",
  "/cookies",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const uniqueStaticRoutes = [...new Set(staticRoutes)];

  const staticEntries: MetadataRoute.Sitemap = uniqueStaticRoutes.map(
    (route) => ({
      url: absoluteUrl(route),
      changeFrequency: route === "/" ? "weekly" : "monthly",
      priority:
        route === "/"
          ? 1
          : route.startsWith("/services/")
            ? 0.8
            : route.startsWith("/research") ||
                route.startsWith("/case-studies") ||
                route === "/resources"
              ? 0.75
              : [
                    "/assessment",
                    "/products",
                    "/agent-as-a-service",
                    "/fde-mastery",
                    "/engineering",
                    "/engineering/fdse",
                    "/security",
                    "/trust-center",
                    "/vulnerability-disclosure",
                    "/sales-engineer",
                    "/docs/api",
                    "/industries",
                  ].includes(route)
                ? 0.85
                : 0.7,
    }),
  );

  const insightEntries: MetadataRoute.Sitemap = insights.map((insight) => ({
    url: absoluteUrl(`/insights/${insight.slug}`),
    lastModified: insight.updatedAt,
    changeFrequency: "monthly",
    priority: 0.6,
  }));

  const researchEntries: MetadataRoute.Sitemap = researchItems.map((item) => ({
    url: absoluteUrl(item.canonicalPath),
    lastModified: item.updatedAt,
    changeFrequency: "monthly",
    priority: 0.75,
  }));

  const allEntries = [...staticEntries, ...insightEntries, ...researchEntries];
  const seen = new Set<string>();

  return allEntries.filter((entry) => {
    if (seen.has(entry.url)) {
      return false;
    }

    seen.add(entry.url);
    return true;
  });
}
