import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  authServiceUrl,
  collaborationSettings,
  deploymentErrors,
  hostedDatabaseOptions,
} from "./preflight";

const production = {
  VERCEL_ENV: "production",
  DATABASE_URL:
    "postgresql://app:password@db.example.com/drafts?sslmode=require",
  NEON_AUTH_BASE_URL: "https://auth.example.com/drafts/auth",
  NEXT_PUBLIC_COLLAB_HOST: "rooms.example.com:443",
  NEON_AUTH_COOKIE_SECRET: randomBytes(32).toString("base64"),
  COLLAB_API_SECRET: randomBytes(32).toString("hex"),
  CONTENT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};

describe("production deployment preflight", () => {
  it("accepts distinct generated secrets and hosted HTTPS/TLS endpoints", () => {
    expect(deploymentErrors(production)).toEqual([]);
    expect(
      deploymentErrors({
        ...production,
        NEXT_PUBLIC_COLLAB_HOST: "https://rooms.example.com/",
      }),
    ).toEqual([]);
    expect(
      deploymentErrors({
        ...production,
        DATABASE_URL: "postgres://db.example.com/db?sslmode=verify-full",
        NEXT_PUBLIC_COLLAB_HOST: "rooms.example.com",
      }),
    ).toEqual([]);
  });

  it("reports all missing settings without printing configured values", () => {
    const errors = deploymentErrors({ VERCEL_ENV: "production" }).join("\n");
    for (const name of Object.keys(production).slice(1))
      expect(errors).toContain(name);
    const badValue = "http://secret:private@example.com/test";
    expect(
      deploymentErrors({ ...production, NEON_AUTH_BASE_URL: badValue }).join(
        " ",
      ),
    ).not.toContain("private");
  });

  it.each([
    ["DATABASE_URL", "postgres://db.example.com/db"],
    ["DATABASE_URL", "postgres://db.example.com/db?sslmode=disable"],
    [
      "DATABASE_URL",
      "postgres://db.example.com/db?sslmode=require&sslmode=disable",
    ],
    ["DATABASE_URL", "postgres://db.example.com/db?sslmode=require&ssl=false"],
    ["DATABASE_URL", "postgres://127.0.0.1/db?sslmode=require"],
    ["DATABASE_URL", "postgres://localhost/db?sslmode=require"],
    ["DATABASE_URL", "https://db.example.com/db?sslmode=require"],
    ["DATABASE_URL", "postgres://db.example.com/?sslmode=require"],
    ["NEON_AUTH_BASE_URL", "http://auth.example.com/auth"],
    ["NEON_AUTH_BASE_URL", "https://localhost:3000/auth"],
    ["NEON_AUTH_BASE_URL", "https://user:password@auth.example.com/auth"],
    ["NEXT_PUBLIC_COLLAB_HOST", "wss://socket.example.org"],
    ["NEXT_PUBLIC_COLLAB_HOST", "127.0.0.1:1999"],
    ["NEXT_PUBLIC_COLLAB_HOST", "0.0.0.0"],
    ["NEXT_PUBLIC_COLLAB_HOST", "localhost"],
    ["NEXT_PUBLIC_COLLAB_HOST", "socket.localhost:1999"],
    ["NEXT_PUBLIC_COLLAB_HOST", "socket.example.org/room"],
    ["NEXT_PUBLIC_COLLAB_HOST", "socket.example.org:65536"],
    ["NEXT_PUBLIC_COLLAB_HOST", "socket.example.org:0"],
    ["NEXT_PUBLIC_COLLAB_HOST", "bad..example.org"],
    ["NEXT_PUBLIC_COLLAB_HOST", "user@socket.example.org"],
    ["COLLAB_API_SECRET", "short"],
    ["COLLAB_API_SECRET", "x".repeat(64)],
    ["COLLAB_API_SECRET", "changeme-this-is-a-placeholder-for-production"],
    ["NEON_AUTH_COOKIE_SECRET", "0123456789abcdef".repeat(3)],
    ["NEON_AUTH_COOKIE_SECRET", " ".repeat(64)],
    ["CONTENT_ENCRYPTION_KEY", randomBytes(30).toString("base64")],
    ["CONTENT_ENCRYPTION_KEY", randomBytes(33).toString("base64")],
    ["CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64url")],
    ["CONTENT_ENCRYPTION_KEY", production.CONTENT_ENCRYPTION_KEY + "\n"],
    ["CONTENT_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64")],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ])("rejects an unsafe %s setting", (name, value) => {
    const errors = deploymentErrors({ ...production, [name]: value });
    expect(errors.join("\n")).toContain(name);
  });

  it.each([
    ["NEON_AUTH_COOKIE_SECRET", production.COLLAB_API_SECRET],
    ["NEON_AUTH_COOKIE_SECRET", production.CONTENT_ENCRYPTION_KEY],
    ["COLLAB_API_SECRET", production.CONTENT_ENCRYPTION_KEY],
  ])("prevents reuse of %s", (name, value) => {
    expect(
      deploymentErrors({ ...production, [name]: value }).join("\n"),
    ).toContain("distinct");
  });

  it("keeps local builds and the preview auth gate independent of production", () => {
    expect(deploymentErrors({})).toEqual([]);
    expect(deploymentErrors({ VERCEL_ENV: "preview" })).toHaveLength(1);
    expect(
      deploymentErrors({
        VERCEL_ENV: "preview",
        NEON_AUTH_BASE_URL: production.NEON_AUTH_BASE_URL,
        NEON_AUTH_COOKIE_SECRET: production.NEON_AUTH_COOKIE_SECRET,
      }),
    ).toEqual([]);
  });
});

describe("authentication transport", () => {
  it("requires verified HTTPS for remote sign-in, including outside Vercel", () => {
    const url = "https://auth.example.org/branch/auth";
    expect(authServiceUrl({ NEON_AUTH_BASE_URL: url })).toBe(url);
    expect(
      authServiceUrl({
        NEON_AUTH_BASE_URL: url,
        NODE_TLS_REJECT_UNAUTHORIZED: "0",
      }),
    ).toBeNull();
    for (const value of [
      "http://auth.example.org/auth",
      "http://localhost.example.org/auth",
      "http://127.0.0.1@example.org/auth",
      "https://secret@example.org/auth",
      "https://auth.example.org/auth?token=secret",
    ]) {
      expect(authServiceUrl({ NEON_AUTH_BASE_URL: value })).toBeNull();
    }
  });

  it("limits the unencrypted fixture exception to local loopback", () => {
    const url = "http://127.0.0.1:3198/auth";
    expect(authServiceUrl({ NEON_AUTH_BASE_URL: url })).toBe(url);
    for (const VERCEL_ENV of ["preview", "production"]) {
      const env = { ...production, VERCEL_ENV, NEON_AUTH_BASE_URL: url };
      expect(authServiceUrl(env)).toBeNull();
      expect(deploymentErrors(env).join(" ")).toContain("NEON_AUTH_BASE_URL");
    }
  });
});

describe("PostgreSQL transport", () => {
  it("forces certificate verification on remote connections regardless of Vercel or the CLI DSN", () => {
    const secure = { ssl: { rejectUnauthorized: true } };
    expect(hostedDatabaseOptions(production)).toEqual(secure);
    expect(
      hostedDatabaseOptions({}, "postgres://db.example.com/db?sslmode=disable"),
    ).toEqual(secure);
    expect(
      hostedDatabaseOptions(production, "postgres://localhost/db"),
    ).toEqual(secure);
    expect(
      hostedDatabaseOptions({}, "postgres://localhost.example.com/db"),
    ).toEqual(secure);
    expect(hostedDatabaseOptions({}, "postgres://localhost/db")).toEqual({});
    expect(
      hostedDatabaseOptions({}, "postgres://127.0.0.1:55437/test"),
    ).toEqual({});
  });
});

describe("collaboration service startup", () => {
  const hosted = {
    APP_URL: "https://app.example.com/",
    COLLAB_API_SECRET: production.COLLAB_API_SECRET,
  };

  it("accepts a secure hosted origin and a separate service credential", () => {
    expect(collaborationSettings(hosted)).toEqual({
      appUrl: "https://app.example.com",
      secret: hosted.COLLAB_API_SECRET,
    });
  });

  it.each(["127.0.0.1:3000", "localhost:3000", "[::1]:3000"])(
    "permits plain HTTP on %s for local testing",
    (host) => {
      const appUrl = `http://${host}`;
      expect(
        collaborationSettings({ APP_URL: appUrl, COLLAB_API_SECRET: "test" }),
      ).toEqual({ appUrl, secret: "test" });
    },
  );

  it.each([
    "",
    "http://example.com",
    "http://localhost.example.org",
    "ftp://localhost",
    "https://example.org/api",
    "https://evil@example.org",
    "https://example.org?q=a",
    "https://example.org#fragment",
  ])("rejects the invalid or insecure origin %s", (APP_URL) => {
    expect(() => collaborationSettings({ ...hosted, APP_URL })).toThrow(
      /APP_URL/,
    );
  });

  it("refuses missing or weak credentials and disabled hosted TLS verification", () => {
    expect(() =>
      collaborationSettings({ APP_URL: "http://localhost" }),
    ).toThrow(/COLLAB_API_SECRET/);
    expect(() =>
      collaborationSettings({ ...hosted, COLLAB_API_SECRET: "short" }),
    ).toThrow(/COLLAB_API_SECRET/);
    expect(() =>
      collaborationSettings({ ...hosted, NODE_TLS_REJECT_UNAUTHORIZED: "0" }),
    ).toThrow(/NODE_TLS/);
  });
});
