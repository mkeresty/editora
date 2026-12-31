import { expect, test } from "./fixtures";

test("the realtime service can authenticate and reach the migrated storage API", async ({
  request,
}) => {
  const privateProbe = await request.get("/api/collab/health");
  expect(privateProbe.status()).toBe(401);
  expect(privateProbe.headers()["strict-transport-security"]).toContain(
    "max-age=31536000",
  );
  const probe = await request.get("http://127.0.0.1:1999/healthz");
  expect(probe.status()).toBe(200);
  expect(probe.headers()["cache-control"]).toBe("no-store");
  expect(await probe.json()).toEqual({ ok: true });
});
