import * as Y from "yjs";

/**
 * A socket acknowledgement only means the room has seen an edit. The server
 * separately acknowledges the exact Yjs snapshot committed to Postgres. A
 * state vector alone cannot distinguish a deletion from its previous state.
 */
export class PendingEdits {
  private updates: Uint8Array[] = [];

  add(update: Uint8Array) {
    this.updates.push(update);
  }

  get dirty() {
    return this.updates.length > 0;
  }

  merge() {
    if (this.updates.length > 1) this.updates = [Y.mergeUpdates(this.updates)];
    return this.updates[0];
  }

  acknowledge(payload: string): "saved" | "error" | null {
    if (!this.dirty) return null;
    try {
      const message = JSON.parse(payload);
      if (message?.type === "save-error") return "error";
      if (message?.type !== "saved" || typeof message.snapshot !== "string")
        return null;
      const bytes = Uint8Array.from(atob(message.snapshot), (byte) =>
        byte.charCodeAt(0),
      );
      const snapshot = Y.decodeSnapshot(bytes);
      if (!Y.snapshotContainsUpdate(snapshot, this.merge())) return null;
      this.updates = [];
      return "saved";
    } catch {
      // Unknown or malformed stateless messages can never clear pending edits.
      return null;
    }
  }
}
