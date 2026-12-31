import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { notifyGithubRooms } from "./github-rooms";
import {
  buildGithubSnapshot,
  captureRoom,
  loadRoom,
  mergeDurableRoom,
  snapshotId,
} from "./room";

vi.mock("server-only", () => ({}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reuses untouched comment anchors across pulls and a cold restart", () => {
  const doc = new Y.Doc();
  loadRoom(doc, { contentMd: "# Before\n\nComment here", ydocState: null });
  const paragraph = doc.getXmlFragment("default").get(1) as Y.XmlElement;
  const anchor = Y.createRelativePositionFromTypeIndex(
    paragraph.get(0) as Y.XmlText,
    8,
  );
  const contentMd = "# After\n\nComment here";
  const ydocState = buildGithubSnapshot(captureRoom(doc), contentMd);
  const resumed = new Y.Doc();
  loadRoom(resumed, { contentMd, ydocState });
  expect(captureRoom(resumed).contentMd).toBe(contentMd);
  expect(
    Y.createAbsolutePositionFromRelativePosition(anchor, resumed)?.index,
  ).toBe(8);
  expect(mergeDurableRoom(doc, snapshotId(doc), ydocState)).toBe(
    snapshotId(resumed),
  );
  expect(captureRoom(doc).contentMd).toBe(contentMd);
});

it("refuses unrelated history or a revision missing a deletion", () => {
  const doc = new Y.Doc();
  loadRoom(doc, { contentMd: "Original", ydocState: null });
  const text = (doc.getXmlFragment("default").get(0) as Y.XmlElement).get(
    0,
  ) as Y.XmlText;
  text.delete(6, 1);
  const before = captureRoom(doc);
  text.delete(6, 1);
  const after = captureRoom(doc);
  expect(mergeDurableRoom(doc, after.snapshot, before.ydocState)).toBeNull();
  const reset = buildGithubSnapshot({ contentMd: "", ydocState: null }, "New");
  expect(mergeDurableRoom(doc, after.snapshot, reset)).toBeNull();
  expect(captureRoom(doc)).toEqual(after);
});

it("sends authenticated invalidations only to the configured room host", async () => {
  vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "rooms.example.org");
  vi.stubEnv("COLLAB_API_SECRET", "test-secret");
  const send = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const id = crypto.randomUUID();
  await notifyGithubRooms([id, id]);
  expect(send).toHaveBeenCalledWith(
    new URL("https://rooms.example.org/github-refresh"),
    expect.objectContaining({
      headers: expect.objectContaining({ "x-collab-secret": "test-secret" }),
      method: "POST",
      redirect: "error",
      body: JSON.stringify({ documentIds: [id] }),
    }),
  );
  vi.stubEnv(
    "NEXT_PUBLIC_COLLAB_HOST",
    "rooms.example.org@another.example.org",
  );
  await expect(notifyGithubRooms([id])).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
