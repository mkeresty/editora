type Fields = { title?: string; contentMd?: string };
export type SaveStatus = "saved" | "dirty" | "saving" | "error";

/** Serialize saves and only write fields this editor actually changed. */
export class DocumentSaves {
  private changes: Fields = {};
  private inFlight: Fields | null = null;
  private request: Promise<void> | null = null;
  private status: SaveStatus = "saved";
  private listeners = new Set<() => void>();
  savedAt: Date | null = null;

  constructor(
    private readonly documentId: string,
    private readonly collaborative: boolean,
    private readonly persist: (
      fields: Fields & { documentId: string },
    ) => Promise<{ ok: boolean }>,
  ) {}

  get dirty() {
    return this.inFlight !== null || Object.keys(this.changes).length !== 0;
  }

  get pending() {
    return { ...this.inFlight, ...this.changes };
  }

  getStatus = () => this.status;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify(status: SaveStatus) {
    this.status = status;
    if (status === "saved") this.savedAt = new Date();
    for (const listener of this.listeners) listener();
  }

  edit(change: Fields) {
    if (change.title !== undefined) this.changes.title = change.title;
    // A room has one durable writer for both Yjs and canonical Markdown.
    if (!this.collaborative && change.contentMd !== undefined) {
      this.changes.contentMd = change.contentMd;
    }
    if (this.dirty) this.notify("dirty");
  }

  flush(): Promise<void> {
    if (this.request) return this.request;
    if (!this.dirty) return Promise.resolve();
    this.request = this.drain().finally(() => {
      this.request = null;
    });
    return this.request;
  }

  private async drain() {
    this.notify("saving");
    while (Object.keys(this.changes).length) {
      const snapshot = this.changes;
      this.inFlight = snapshot;
      this.changes = {};
      try {
        const result = await this.persist({
          documentId: this.documentId,
          ...snapshot,
        });
        if (!result.ok) throw new Error("Save failed");
      } catch {
        this.changes = { ...snapshot, ...this.changes };
        this.inFlight = null;
        this.notify("error");
        return;
      }
    }
    this.inFlight = null;
    this.notify("saved");
  }
}

export type SourceDraft = { base: string; value: string; dirty: boolean };

/** Never replace a shared fragment if it has moved on since the draft began. */
export function sourceAction(
  draft: SourceDraft,
  current: string,
  live: boolean,
) {
  if (!draft.dirty) return "refresh";
  if (draft.base !== current) return "conflict";
  return live ? "apply" : "wait";
}
