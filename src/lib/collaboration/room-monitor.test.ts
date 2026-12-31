import { HocuspocusProvider } from "@hocuspocus/provider";
import { expect, it, vi } from "vitest";
import { createRoomServer } from "../../../server/rooms";
import { createCollabTicket } from "./ticket";

it("emits one redacted failure and retains the pending write when the last peer leaves", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let outage = true;
  const pending: string[] = [];
  const secret = crypto.randomUUID();
  const name = crypto.randomUUID();
  const uid = crypto.randomUUID();
  vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
    if (init.method === "GET")
      return Response.json({ contentMd: "", ydocState: null, revision: "0" });
    const body = String(init.body);
    if (JSON.parse(body).actorId === null)
      return Response.json({ revision: "1" });
    pending.push(body);
    if (outage) throw new Error("sensitive " + secret + " " + name + " " + uid);
    return Response.json({ revision: "2" });
  });
  const server = createRoomServer({
    port: 0,
    secret,
    appUrl: "http://127.0.0.1",
    debounce: 10,
    retryMs: 80,
    stopOnSignals: false,
  });
  let peer: HocuspocusProvider | undefined;
  function leave() {
    peer?.destroy();
    peer?.document.destroy();
    peer = undefined;
  }
  try {
    await server.listen();
    expect(info.mock.calls).toEqual([
      [JSON.stringify({ event: "room_started" })],
    ]);
    const token = await createCollabTicket({
      secret,
      uid,
      doc: name,
      name: uid,
      canWrite: true,
    });
    peer = new HocuspocusProvider({ name, token, url: server.webSocketURL });
    await vi.waitFor(() => expect(peer?.isSynced).toBe(true));
    peer.document.getMap("draft").set("value", "private");
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
    leave();
    const attempts = pending.length;
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(attempts));
    expect(server.hocuspocus.documents.has(name)).toBe(true);
    outage = false;
    await vi.waitFor(
      () => expect(server.hocuspocus.documents.has(name)).toBe(false),
      { timeout: 5000 },
    );
    expect(pending.length).toBeGreaterThan(attempts + 1);
    expect(new Set(pending).size).toBe(1);
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: "room_save_failed", reason: "unavailable" })],
    ]);
  } finally {
    outage = false;
    leave();
    await server.destroy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
