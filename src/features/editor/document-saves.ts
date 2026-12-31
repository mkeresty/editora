type Fields = { title?: string; contentMd?: string };
export type SaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict";

type SaveResult = {
  ok: boolean;
  savedTitle?: string;
  currentTitle?: string;
};

/** Serialize saves and only write fields this editor actually changed. */
export class DocumentSaves {
  private changes: Fields = {};
  private inFlight: Fields | null = null;
  private request: Promise<void> | null = null;
  private status: SaveStatus = "saved";
  private title: string;
  private conflict: string | null = null;
  private listeners = new Set<() => void>();
  savedAt: Date | null = null;

  constructor(
    private readonly documentId: string,
    private readonly collaborative: boolean,
    private readonly persist: (
      fields: Fields & { documentId: string; expectedTitle?: string },
    ) => Promise<SaveResult>,
    private baseTitle: string,
  ) {
    this.title = baseTitle;
  }

  get dirty() {
    return this.inFlight !== null || Object.keys(this.changes).length !== 0;
  }

  get pending() {
    return { ...this.inFlight, ...this.changes };
  }

  getStatus = () => this.status;
  getTitle = () => this.title;
  getTitleConflict = () => this.conflict;

  // Never advance the baseline of an interrupted or in-flight rename from a
  // page refresh. The user's draft was based on the last acknowledged title.
  receiveTitle(title: string) {
    if (this.pending.title !== undefined || this.title === title) return;
    this.baseTitle = this.title = title;
    for (const listener of this.listeners) listener();
  }

  resolveTitle(choice: "mine" | "shared") {
    if (this.conflict === null) return;
    this.baseTitle = this.conflict;
    this.conflict = null;
    if (choice === "shared") {
      this.title = this.baseTitle;
      delete this.changes.title;
    }
    this.notify(this.dirty ? "dirty" : "saved");
    return this.flush();
  }

  private get canFlush() {
    return (
      this.changes.contentMd !== undefined ||
      (this.conflict === null && this.changes.title !== undefined)
    );
  }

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
    if (change.title !== undefined)
      this.title = this.changes.title = change.title;
    // A room has one durable writer for both Yjs and canonical Markdown.
    if (!this.collaborative && change.contentMd !== undefined) {
      this.changes.contentMd = change.contentMd;
    }
    if (this.dirty) this.notify(this.canFlush ? "dirty" : "conflict");
  }

  flush(): Promise<void> {
    if (this.request) return this.request;
    if (!this.canFlush) return Promise.resolve();
    this.request = this.drain().finally(() => {
      this.request = null;
    });
    return this.request;
  }

  private async drain() {
    this.notify("saving");
    while (this.canFlush) {
      // A disputed rename must not block unrelated solo Markdown writes.
      const snapshot = this.changes;
      this.changes = {};
      if (this.conflict !== null) {
        this.changes.title = snapshot.title;
        delete snapshot.title;
      }
      this.inFlight = snapshot;
      try {
        const result = await this.persist({
          documentId: this.documentId,
          ...snapshot,
          ...(snapshot.title !== undefined && {
            expectedTitle: this.baseTitle,
          }),
        });
        if (
          !result.ok &&
          result.currentTitle !== undefined &&
          snapshot.title !== undefined
        ) {
          this.conflict = result.currentTitle;
          this.changes = { ...snapshot, ...this.changes };
          this.inFlight = null;
          this.notify("conflict");
          continue;
        }
        if (!result.ok) throw new Error("Save failed");
        if (snapshot.title !== undefined) {
          this.baseTitle = result.savedTitle ?? snapshot.title;
          if (this.changes.title === undefined) this.title = this.baseTitle;
        }
      } catch {
        this.changes = { ...snapshot, ...this.changes };
        this.inFlight = null;
        this.notify("error");
        return;
      }
    }
    this.inFlight = null;
    this.notify(this.conflict === null ? "saved" : "conflict");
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
