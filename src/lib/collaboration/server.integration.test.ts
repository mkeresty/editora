import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { documentVersion } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";
import { captureRoom, loadRoom } from "./room";

describe.skipIf(!process.env.TEST_DATABASE_URL)("room storage boundary", () => {
  const fixture = workspaceFixture();

  function state(contentMd: string) {
    const doc = new Y.Doc();
    loadRoom(doc, { contentMd, ydocState: null });
    const { ydocState } = captureRoom(doc);
    doc.destroy();
    return { contentMd, ydocState };
  }

  it("denies untrusted callers and validates service requests before storage", async () => {
    const { GET } = await import("@/app/api/collab/document/route");
    const { POST } = await import("@/app/api/collab/save/route");
    const id = await fixture.newDocument();
    const url = "http://localhost/api/collab/document?documentId=" + id;
    vi.stubEnv("COLLAB_API_SECRET", "test-key");
    const headers = { "x-collab-secret": "test-key" };
    expect((await GET(new Request(url))).status).toBe(401);
    expect(
      (
        await POST(
          new Request(url, {
            method: "POST",
            headers: { "x-collab-secret": "test-bad" },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await POST(new Request(url, { method: "POST", headers, body: "null" })))
        .status,
    ).toBe(400);
    const response = await GET(new Request(url, { headers }));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      contentMd: "",
      ydocState: null,
      revision: expect.any(String),
    });
  });

  it("only seeds unchanged Markdown once and never attributes it to a reader", async () => {
    const { getDocumentRoomState, saveCollabSnapshot } =
      await import("./server");
    const documentId = await fixture.newDocument();
    const original = await getDocumentRoomState(documentId);
    const base = { documentId, actorId: null, revision: original!.revision };
    expect(await saveCollabSnapshot({ ...base, ...state("Altered") })).toEqual({
      error: "conflict",
    });
    const seed = { ...base, ...state("") };
    const first = await saveCollabSnapshot(seed);
    expect(first.revision).toBeTruthy();
    expect(await saveCollabSnapshot(seed)).toEqual(first);
    expect(
      await saveCollabSnapshot({
        ...seed,
        revision: first.revision!,
        ...state(""),
      }),
    ).toEqual({ error: "conflict" });
    expect(
      await fixture.db
        .select()
        .from(documentVersion)
        .where(eq(documentVersion.documentId, documentId)),
    ).toHaveLength(0);
  });

  it("checkpoints a racing draft even when its edited paragraph was removed upstream", async () => {
    const { getDocumentRoomState, saveCollabSnapshot } =
      await import("./server");
    const documentId = await fixture.newDocument();
    const write = {
      documentId,
      revision: (await getDocumentRoomState(documentId))!.revision,
      actorId: fixture.editor,
      beforeMergeMd: "Unsaved typing",
      ...state(""),
    };
    const result = await saveCollabSnapshot(write);
    expect(result.revision).toBeTruthy();
    expect(await saveCollabSnapshot(write)).toEqual(result);
    const versions = await fixture.db
      .select()
      .from(documentVersion)
      .where(eq(documentVersion.documentId, documentId))
      .orderBy(documentVersion.versionNumber);
    expect(versions.map((v) => v.contentMd)).toEqual(["Unsaved typing", ""]);
  });

  it("rejects foreign writes and serializes competing saves without reverting title changes", async () => {
    const { getDocumentRoomState, saveCollabSnapshot } =
      await import("./server");
    const documentId = await fixture.newDocument();
    const base = {
      documentId,
      revision: (await getDocumentRoomState(documentId))!.revision,
    };
    await fixture.docs.renameDocument({
      userId: fixture.owner,
      documentId,
      title: "New title",
    });
    for (const actorId of [fixture.viewer, fixture.outsider]) {
      expect(
        await saveCollabSnapshot({ ...base, actorId, ...state("Denied") }),
      ).toEqual({ error: "forbidden" });
    }
    const candidates = ["First", "Second"].map((text) => ({
      ...base,
      actorId: fixture.editor,
      ...state(text),
    }));
    const results = await Promise.all(candidates.map(saveCollabSnapshot));
    const winner = results.findIndex((r) => r.revision);
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(results[1 - winner]).toEqual({ error: "conflict" });
    expect(await saveCollabSnapshot(candidates[winner])).toEqual(
      results[winner],
    );
    const snapshot = await getDocumentRoomState(documentId);
    expect(snapshot?.contentMd).toBe(candidates[winner].contentMd);
    expect(snapshot?.ydocState).toBe(candidates[winner].ydocState);
    const versions = await fixture.db
      .select()
      .from(documentVersion)
      .where(eq(documentVersion.documentId, documentId));
    expect(versions).toMatchObject([
      {
        createdBy: fixture.editor,
        title: "New title",
        contentMd: snapshot?.contentMd,
      },
    ]);
  });
});
