// Isolated HTTP entry point for the production-build variant of room-load.ts.
// The parent owns the disposable database and all process lifetimes.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import next from "next";

async function serve() {
  assert(process.send && process.env.NODE_ENV === "production");
  assert.match(
    process.env.DATABASE_URL ?? "",
    /^postgres:\/\/postgres@127\.0\.0\.1:\d+\/room_load_[a-f0-9]{32}$/,
  );
  process.once("disconnect", () => process.exit(1));
  const app = next({ dev: false, hostname: "127.0.0.1" });
  await app.prepare();
  const handle = app.getRequestHandler();
  let saves = 0;
  const failAt = Number(process.env.LOAD_FAIL_SAVE_NUMBER);
  const server = createServer((req, res) => {
    if (
      req.headers["x-collab-secret"] !== process.env.COLLAB_API_SECRET ||
      !/^\/api\/collab\/(?:document|health|save)(?:\?|$)/.test(req.url ?? "")
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === "/api/collab/save") {
      const started = performance.now();
      res.once("finish", () => {
        process.send?.({
          status: res.statusCode,
          ms: performance.now() - started,
        });
      });
      if (++saves === failAt) {
        req.resume();
        res.writeHead(503).end();
        return;
      }
    }
    void handle(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  process.send("http://127.0.0.1:" + address.port);
}

void serve().catch(() => {
  console.error("Could not start isolated storage. Run bun run build first.");
  process.exit(1);
});
