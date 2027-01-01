import { saveAlerts } from "../../../server/save-alerts";
import { createServer } from "node:http";
import { once } from "node:events";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { expect, it, vi } from "vitest";
import { createRoomServer } from "../../../server/rooms";
import { createCollabTicket } from "./ticket";

it("emits one redacted failure and retains the pending write when the last peer leaves", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let outage = true;
  const pending: string[] = [];
  const alerts: string[] = [];
  const secret = crypto.randomUUID();
  const name = crypto.randomUUID();
  const uid = crypto.randomUUID();
  vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
    if (_url.hostname === "alerts.invalid") {
      alerts.push(String(init.body));
      return new Response(null, { status: 204 });
    }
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
    saveAlertUrl: "https://alerts.invalid/secret",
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
    await vi.waitFor(() => expect(alerts).toHaveLength(2));
    expect(alerts.map((body) => JSON.parse(body).text)).toEqual([
      "Editora alert: a collaborative save failed. Check room storage and pending retries.",
      "Editora recovery: all affected rooms have saved successfully.",
    ]);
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

it("delivers one redacted incident and one recovery to a separate receiver across rooms", async () => {
  const received: string[] = [];
  const receiver = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    received.push(body);
    response.writeHead(204).end();
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  try {
    const address = receiver.address();
    if (!address || typeof address === "string")
      throw Error("Missing receiver");
    const route = vi.fn<typeof fetch>((_, init) =>
      fetch("http://127.0.0.1:" + address.port, init),
    );
    const alerts = saveAlerts("https://alerts.invalid/test", route)!;
    alerts.failed("one");
    alerts.failed("one");
    alerts.failed("two");
    alerts.saved("unrelated");
    alerts.saved("two");
    await vi.waitFor(() => expect(received).toHaveLength(1));
    alerts.saved("one");
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(received.map((x) => JSON.parse(x).text)).toEqual([
      "Editora alert: a collaborative save failed. Check room storage and pending retries.",
      "Editora recovery: all affected rooms have saved successfully.",
    ]);
    expect(route.mock.calls[0][1]).toMatchObject({
      method: "POST",
      redirect: "error",
    });
  } finally {
    receiver.close();
    receiver.closeAllConnections();
  }
});
