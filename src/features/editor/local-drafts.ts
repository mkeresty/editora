// No credentials, titles, Markdown or Yjs updates are stored in the clear.
export type Draft = { title: string; contentMd: string };
type Header = { scope: string; writer: string; updated: number };
type RecordData = Header & { iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer };
export type Recovered = Header & Draft;

const codec = new TextEncoder();
const lifetime = 7 * 24 * 60 * 60 * 1000;

function parameters({
  scope,
  writer,
  updated,
  iv,
}: Header & Pick<RecordData, "iv">) {
  const additionalData = codec.encode(JSON.stringify([scope, writer, updated]));
  return { name: "AES-GCM", iv, additionalData };
}

export async function importDraftKey(value: string) {
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealDraft(
  key: CryptoKey,
  header: Header,
  draft: Draft,
): Promise<RecordData> {
  const record = { ...header, iv: crypto.getRandomValues(new Uint8Array(12)) };
  const sealed = await crypto.subtle.encrypt(
    parameters(record),
    key,
    codec.encode(JSON.stringify(draft)),
  );
  return { ...record, sealed };
}

export async function readDraft(
  key: CryptoKey,
  record: RecordData,
): Promise<Recovered> {
  const data = await crypto.subtle.decrypt(
    parameters(record),
    key,
    record.sealed,
  );
  const { title, contentMd } = JSON.parse(new TextDecoder().decode(data));
  if (typeof title !== "string" || typeof contentMd !== "string")
    throw new Error("Invalid draft");
  return {
    title,
    contentMd,
    scope: record.scope,
    writer: record.writer,
    updated: record.updated,
  };
}

let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("editora-local-drafts", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("drafts", {
        keyPath: ["scope", "writer"],
      });
      store.createIndex("scope", "scope");
      store.createIndex("updated", "updated");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        connection = undefined;
      };
      resolve(request.result);
    };
  }));
}

async function write(operation: (store: IDBObjectStore) => void) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("drafts", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    operation(tx.objectStore("drafts"));
  });
}

// A separate writer per page prevents duplicate tabs clobbering one another.
// Only an editor in that page may clear its own snapshot on a durable save.
export function saveDraft(record: RecordData) {
  return write((store) => store.put(record));
}

export function removeDraft(scope: string, writer: string, updated?: number) {
  return write((store) => {
    const id = [scope, writer];
    if (updated === undefined) {
      store.delete(id);
      return;
    }
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result?.updated === updated) store.delete(id);
    };
  });
}

export async function listDrafts(
  key: CryptoKey,
  scope: string,
  writer: string,
) {
  const cutoff = Date.now() - lifetime;
  await write((store) => {
    const request = store
      .index("updated")
      .openCursor(IDBKeyRange.upperBound(cutoff));
    request.onsuccess = () => {
      request.result?.delete();
      request.result?.continue();
    };
  });
  const db = await database();
  const records = await new Promise<RecordData[]>((resolve, reject) => {
    const request = db
      .transaction("drafts")
      .objectStore("drafts")
      .index("scope")
      .getAll(scope);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const active = new Set(
    (await navigator.locks?.query())?.held?.map((lock) => lock.name),
  );
  const found: Recovered[] = [];
  let unreadable = false;
  for (const record of records) {
    if (record.writer === writer || active.has(record.writer)) continue;
    try {
      found.push(await readDraft(key, record));
    } catch {
      unreadable = true;
    }
  }
  return { found: found.sort((a, b) => b.updated - a.updated), unreadable };
}
