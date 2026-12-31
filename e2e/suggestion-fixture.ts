import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Trust one disposable loopback certificate in the local Next.js process only.
// The adapter still has to pass normal HTTPS verification.
export function suggestionFixture() {
  const dir = mkdtempSync(join(tmpdir(), "editora-playwright-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, "adapter.pem");
  const key = join(dir, "adapter.key");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );

  const token = randomUUID();
  const workspace = (process.env.EDITORIAL_TEST_WORKSPACE ??= randomUUID());
  return {
    fixture: { FIXTURE_CERT: cert, FIXTURE_KEY: key, FIXTURE_TOKEN: token },
    app: {
      COPYEDIT_ROOM_ORIGIN: "http://127.0.0.1:1999",
      SUGGESTION_TOKEN: token,
      SUGGESTION_URL: "https://127.0.0.1:3199/copyedit",
      SUGGESTION_WORKSPACE_IDS: workspace,
      NODE_EXTRA_CA_CERTS: cert,
    },
  };
}
