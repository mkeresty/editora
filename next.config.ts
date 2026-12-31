import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next dev logs Server Function arguments by default. They include drafts,
  // comments, invitation credentials and account data.
  logging: {
    serverFunctions: false,
    incomingRequests: false,
    browserToTerminal: false,
  },
  async headers() {
    return [
      "/app/:path*",
      "/join/:path*",
      "/join/:path*",
      "/api/:path*",
      "/auth/:path*",
      "/sign-in",
      "/sign-up",
      "/verify-email",
    ].map((source) => ({
      source,
      headers: [
        { key: "Cache-Control", value: "private, no-store, max-age=0" },
        {
          key: "Referrer-Policy",
          value: source === "/app/:path*" ? "same-origin" : "no-referrer",
        },
      ],
    }));
  },
};

export default nextConfig;
