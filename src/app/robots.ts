import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  // Crawlers need to see the noindex response on non-public pages.
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: "https://editora.sh/sitemap.xml",
  };
}
