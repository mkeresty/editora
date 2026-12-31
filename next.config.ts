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
    const privateRoutes = [
      "/app/:path*",
      "/join/:path*",
      "/guest/:path*",
      "/reset-password",
      "/api/:path*",
      "/auth/:path*",
      "/sign-in",
      "/sign-up",
      "/verify-email",
    ].map((source) => ({
      source,
      headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Cache-Control", value: "private, no-store, max-age=0" },
        {
          key: "Referrer-Policy",
          value: source === "/app/:path*" ? "same-origin" : "no-referrer",
        },
      ],
    }));
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
      {
        source: "/",
        // A same-origin analytics request must not carry the landing URL's query.
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
      },
      ...privateRoutes,
    ];
  },
};

export default nextConfig;
