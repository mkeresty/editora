import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  // Only public editorial pages belong here. Never enumerate workspace data.
  return [{ url: "https://editora.sh/" }];
}
