type Fields = { title?: string; contentMd?: string };
export type SaveStatus = "saved" | "dirty" | "saving" | "error";

/** Serialize saves and only write fields this editor actually changed. */
export class DocumentSaves {
  private changes: Fields = {};
  private saving = false;

  constructor(
    private readonly documentId: string,
    private readonly collaborative: boolean,
    private readonly persist: (
      fields: Fields & { documentId: string },
    ) => Promise<{ ok: boolean }>,
    private readonly notify: (status: SaveStatus) => void,
  ) {}

  get dirty() {
    return this.saving || Object.keys(this.changes).length !== 0;
  }

  edit(change: Fields) {
    if (change.title !== undefined) this.changes.title = change.title;
    // A room has one durable writer for both Yjs and canonical Markdown.
    if (!this.collaborative && change.contentMd !== undefined) {
      this.changes.contentMd = change.contentMd;
    }
    if (this.dirty) this.notify("dirty");
  }

  async flush() {
    if (this.saving || !this.dirty) return;
    this.saving = true;
    this.notify("saving");
    while (Object.keys(this.changes).length) {
      const snapshot = this.changes;
      this.changes = {};
      try {
        const result = await this.persist({
          documentId: this.documentId,
          ...snapshot,
        });
        if (!result.ok) throw new Error("Save failed");
      } catch {
        this.changes = { ...snapshot, ...this.changes };
        this.saving = false;
        this.notify("error");
        return;
      }
    }
    this.saving = false;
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
