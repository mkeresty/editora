import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { MAX_ANCHOR_LENGTH, MAX_MESSAGE_LENGTH, MAX_QUOTE_LENGTH } from "./types";
import { messageBody, validateAnchor } from "./validation";

const solo = { quote: "Selected text", start: null, end: null };

function position(name: string) {
  const doc = new Y.Doc();
  const root = doc.getXmlFragment(name);
  const encoded = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(root, 0));
  doc.destroy();
  return Buffer.from(encoded).toString("base64");
}

describe("comment input", () => {
  it("accepts quote-only and paired Yjs positions", () => {
    expect(() => validateAnchor(solo)).not.toThrow();
    const value = position("default");
    expect(() => validateAnchor({ ...solo, start: value, end: value })).not.toThrow();
  });

  it("rejects malformed positions, unrelated named roots and partial anchors", () => {
    const start = position("default");
    for (const end of [
      null,
      "",
      "AA==",
      "💬",
      start + "AA==",
      position("other"),
      "A".repeat(MAX_ANCHOR_LENGTH + 1),
    ]) {
      expect(() => validateAnchor({ ...solo, start, end })).toThrow(/select the text/i);
    }
  });

  it("requires bounded nonempty quotes and messages", () => {
    for (const quote of ["", "   ", "\0", "X".repeat(MAX_QUOTE_LENGTH + 1)]) {
      expect(() => validateAnchor({ ...solo, quote })).toThrow();
    }
    for (const body of ["", "   ", "\0", null, 42, "X".repeat(MAX_MESSAGE_LENGTH + 1)]) {
      expect(() => messageBody(body)).toThrow();
    }
    expect(messageBody("  Looks good!  ")).toBe("Looks good!");
  });
});
