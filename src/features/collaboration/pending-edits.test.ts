import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { PendingEdits } from "./pending-edits";

function saved(doc: Y.Doc) {
  return JSON.stringify({
    type: "saved",
    snapshot: Buffer.from(Y.encodeSnapshot(Y.snapshot(doc))).toString("base64"),
  });
}

function track(doc: Y.Doc) {
  const pending = new PendingEdits();
  doc.on("update", (update, _origin, _doc, tx) => {
    if (tx.local) pending.add(update);
  });
  return pending;
}

describe("durable multiplayer acknowledgements", () => {
  it("never clears a deletion on an older snapshot with the same clocks", () => {
    const doc = new Y.Doc();
    const pending = track(doc);
    doc.getText().insert(0, "important");
    const previous = saved(doc);
    const vector = Y.encodeStateVector(doc);
    doc.getText().delete(0, 9);
    expect(Y.encodeStateVector(doc)).toEqual(vector);
    expect(pending.acknowledge(previous)).toBeNull();
    expect(pending.dirty).toBe(true);
    expect(pending.acknowledge(saved(doc))).toBe("saved");
    expect(pending.dirty).toBe(false);
  });

  it("requires all local updates but allows extra remote edits in the snapshot", () => {
    const doc = new Y.Doc();
    const room = new Y.Doc();
    const pending = track(doc);
    room.getText().insert(0, "remote");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(room));
    expect(pending.dirty).toBe(false);
    doc.getText().insert(0, "first ");
    Y.applyUpdate(room, Y.encodeStateAsUpdate(doc));
    doc.getText().insert(0, "next ");
    expect(pending.acknowledge(saved(room))).toBeNull();
    Y.applyUpdate(room, pending.merge());
    room.getText().insert(0, "more ");
    expect(pending.acknowledge(saved(room))).toBe("saved");
    expect(pending.acknowledge(saved(room))).toBeNull();
  });

  it("keeps failed and malformed acknowledgements recoverable after navigation", () => {
    const doc = new Y.Doc();
    const pending = track(doc);
    doc.getText().insert(0, "offline text");
    expect(pending.acknowledge('{"type":"save-error"}')).toBe("error");
    expect(pending.acknowledge("not JSON")).toBeNull();
    expect(pending.acknowledge('{"type":"saved","snapshot":"%"}')).toBeNull();
    expect(pending.acknowledge('{"type":"saved"}')).toBeNull();
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, pending.merge());
    Y.applyUpdate(reopened, pending.merge());
    expect(reopened.getText().toString()).toBe("offline text");
    expect(pending.acknowledge(saved(reopened))).toBe("saved");
  });
});
