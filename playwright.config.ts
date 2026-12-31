import { defineConfig } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { suggestionFixture } from "./e2e/suggestion-fixture";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const external = process.env.E2E_EXTERNAL_SERVER === "1";
const hosted = process.env.E2E_HOSTED_AUTH === "1";
// Traces and failure snapshots include cookies, request bodies and the DOM.
// Keep them only for local runs with the disposable test service.
const privateRun = external || hosted || Boolean(process.env.CI);
if (privateRun) process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
const database = process.env.TEST_DATABASE_URL;
// The restart test owns its child process. Never run it against an external
// service or a hosted identity provider. The worker inherits this test secret.
const restart = process.env.E2E_RESTART === "1";
if (restart && (external || hosted))
  throw new Error("Room restart tests require the local fixture stack.");
const secret =
  restart || (!external && !hosted)
    ? (process.env.EDITORIAL_TEST_ROOM_SECRET ??= randomUUID())
    : randomUUID();
// Workers and the local Next.js process use the same disposable data key.
// Never copy a deployed key from a developer's environment into test data.
process.env.EDITORIAL_TEST_KEY ??= randomBytes(32).toString("base64");
process.env.CONTENT_ENCRYPTION_KEY = process.env.EDITORIAL_TEST_KEY;
const authUrl = "http://127.0.0.1:3198";

if (
  !external &&
  (!database ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(database).hostname))
) {
  throw new Error(
    "Set TEST_DATABASE_URL to a migrated local PostgreSQL test database.",
  );
}

const adapter = !external && !hosted ? suggestionFixture() : null;

export default defineConfig({
  testDir: "./e2e",
  ...(restart ? { testMatch: "**/*.restart.ts" } : {}),
  timeout: 90_000,
  expect: { timeout: 12_000 },
  retries: 0,
  workers: 2,
  preserveOutput: privateRun ? "never" : "failures-only",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: privateRun ? "off" : "retain-on-failure",
  },
  webServer: external
    ? undefined
    : [
        ...(!hosted
          ? [
              {
                command: "node e2e/auth-service.mjs",
                url: authUrl + "/health",
                env: adapter?.fixture,
              },
            ]
          : []),
        ...(restart
          ? []
          : [
              {
                command: "bun run collab",
                url: "http://127.0.0.1:1999",
                env: {
                  PORT: "1999",
                  APP_URL: `http://localhost:${PORT}`,
                  COLLAB_API_SECRET: secret,
                },
              },
            ]),
        {
          command: `bun run ${process.env.E2E_PRODUCTION === "1" ? "start" : "dev"} --hostname 127.0.0.1 --port ${PORT}`,
          url: `http://localhost:${PORT}`,
          timeout: 90_000,
          env: {
            DATABASE_URL: database ?? "",
            SUGGESTION_URL: "",
            SUGGESTION_TOKEN: "",
            SUGGESTION_WORKSPACE_IDS: "",
            ...adapter?.app,
            CONTENT_ENCRYPTION_KEY: process.env.EDITORIAL_TEST_KEY,
            NEXT_PUBLIC_COLLAB_HOST: "127.0.0.1:1999",
            COLLAB_API_SECRET: secret,
            ...(!hosted
              ? {
                  NODE_OPTIONS: "--import=./e2e/github-fixture.mjs",
                  GITHUB_SYNC_REPOSITORIES: "*",
                  GITHUB_WORKSPACE_IDS: "*",
                  GITHUB_APP_SLUG: "fixture-reader",
                  GITHUB_PUBLISH_SLUG: "fixture-publisher",
                  GITHUB_PUBLISH_CLIENT_ID: "fixture-publisher",
                  GITHUB_PUBLISH_CLIENT_SECRET: "fixture-publisher-secret",
                  GITHUB_APP_CLIENT_ID: "fixture-client",
                  GITHUB_APP_CLIENT_SECRET: "fixture-secret",
                  GITHUB_APP_CALLBACK_URL: `http://localhost:${PORT}/api/github/callback`,
                  NEON_AUTH_BASE_URL: authUrl + "/auth",
                  NEON_AUTH_COOKIE_SECRET: randomUUID(),
                }
              : {}),
          },
        },
      ],
});
