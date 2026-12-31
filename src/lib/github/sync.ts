import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { document, folder, githubSource, workspaceMember } from "@/db/schema";
import {
  MAX_MARKDOWN_BYTES,
  readMarkdownFile,
} from "@/features/documents/markdown-file";
import { buildGithubSnapshot } from "@/lib/collaboration/room";
import { notifyGithubRooms } from "@/lib/collaboration/github-rooms";
import { recordDocumentVersion } from "@/lib/history/record";
import { isUuid } from "@/lib/workspaces/access";
import { githubConfig, githubConfigured } from "./auth";
import {
  lockOwner,
  parseGithubDirectory,
  type GithubDirectory,
} from "./directories";
import { mergeMarkdown } from "./merge";
import { checkInput } from "./import";
import { importFile, lockDestination } from "./source";
import { refreshSyncGrant, type SyncGrant } from "./sync-auth";
import { syncCommit, syncRead, syncTree } from "./sync-provider";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Link = { path: string; documentId: string };
type State = {
  userId: string;
  workspaceId: string;
  folderId: string;
  binding: string;
  grant: SyncGrant;
  status: "pending" | "active" | "conflict" | "error";
  lastRun: string | null;
  conflicts: string[];
  // Encrypted with the existing sync state. Remember only fingerprints, not
  // downloaded bodies. A blocked file must not consume the next pass's budget.
  blocked?: { path: string; revision: string; problem?: string }[];
  connectionId?: string;
  linked: Link[];
  seen: string[];
  notify: string[];
  failedReads?: string[];
  intents?: (Link & { blobSha: string })[];
  lease?: { id: string; until: number };
};
const fields = {
  id: folder.id,
  name: folder.name,
  githubDirectory: folder.githubDirectory,
  githubSync: folder.githubSync,
  workspaceId: folder.workspaceId,
};
const prefix = (d: GithubDirectory) => (d.directory ? d.directory + "/" : "");
const binding = (d: GithubDirectory) =>
  JSON.stringify([d.repositoryId, d.repository, d.branch, d.directory]);
export function syncAllowed(repository: string) {
  const scope = process.env.GITHUB_SYNC_REPOSITORIES?.trim();
  if (!scope) return false;
  try {
    checkInput({ repository, path: "" }, true);
  } catch {
    return false;
  }
  // This gate controls rollout only. syncTree and syncCommit still check
  // the publisher installation, repository identity and user permissions.
  return (
    scope === "*" ||
    scope
      .split(",")
      .some((s) => s.trim().toLowerCase() === repository.toLowerCase())
  );
}
function enabled(workspaceId: string, d: GithubDirectory) {
  return (
    githubConfigured(workspaceId) &&
    githubConfig(true) &&
    syncAllowed(d.repository)
  );
}
function member(userId: string, workspaceId: string) {
  return and(
    eq(workspaceMember.workspaceId, workspaceId),
    eq(workspaceMember.userId, userId),
    eq(workspaceMember.role, "owner"),
  );
}
async function persist(tx: Tx, state: State) {
  await tx
    .update(folder)
    .set({ githubSync: JSON.stringify(state), updatedAt: new Date() })
    .where(eq(folder.id, state.folderId));
}
export async function enableGithubSync(
  userId: string,
  workspaceId: string,
  folderId: string,
  grant: SyncGrant,
) {
  if (!isUuid(workspaceId) || !isUuid(folderId)) throw Error("Invalid folder");
  await db.transaction(async (tx) => {
    if (!(await lockOwner(tx, userId, workspaceId)))
      throw Error("Owner required");
    const rows = await tx
      .select(fields)
      .from(folder)
      .where(
        and(
          eq(folder.workspaceId, workspaceId),
          isNotNull(folder.githubDirectory),
        ),
      );
    const row = rows.find((r) => r.id === folderId);
    const d = row && parseGithubDirectory(workspaceId, row);
    if (!d || row?.githubSync || !enabled(workspaceId, d))
      throw Error("Sync unavailable");
    for (const other of rows) {
      if (!other.githubSync) continue;
      const c = parseGithubDirectory(workspaceId, other);
      if (
        c &&
        c.repositoryId === d.repositoryId &&
        c.branch === d.branch &&
        (prefix(c).startsWith(prefix(d)) || prefix(d).startsWith(prefix(c)))
      )
        throw Error("Overlapping GitHub folders");
    }
    await persist(tx, {
      userId,
      workspaceId,
      folderId,
      grant,
      binding: binding(d),
      connectionId: randomUUID(),
      status: "pending",
      lastRun: null,
      conflicts: [],
      seen: [],
      linked: [],
      notify: [],
    });
  });
}
export async function stopGithubSync(
  userId: string,
  workspaceId: string,
  folderId: string,
) {
  if (!isUuid(workspaceId) || !isUuid(folderId)) return;
  await db.transaction(async (tx) => {
    if (await lockOwner(tx, userId, workspaceId))
      await tx
        .update(folder)
        .set({ githubSync: null })
        .where(
          and(eq(folder.workspaceId, workspaceId), eq(folder.id, folderId)),
        );
  });
}
export async function getGithubSyncStates(userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) return [];
  const rows = await db
    .select(fields)
    .from(folder)
    .innerJoin(
      workspaceMember,
      eq(workspaceMember.workspaceId, folder.workspaceId),
    )
    .where(and(member(userId, workspaceId), isNotNull(folder.githubSync)));
  return rows.flatMap((row) => {
    const {
      folderId,
      workspaceId: id,
      status,
      lastRun,
      conflicts,
      blocked,
      linked,
    } = JSON.parse(row.githubSync!) as State;
    return id === workspaceId && folderId === row.id
      ? [
          {
            folderId,
            status,
            lastRun,
            conflicts,
            linked,
            reviewable: blocked?.map((b) => b.path),
          },
        ]
      : [];
  });
}

// Never keep an editor locked while downloading GitHub files. Claim a short
// lease and durably rotate expiring credentials before doing provider work.
async function locked(tx: Tx, id: string) {
  const [row] = await tx
    .select(fields)
    .from(folder)
    .where(eq(folder.id, id))
    .for("no key update");
  if (!row?.githubSync) return;
  const state = JSON.parse(row.githubSync) as State;
  if (state.folderId !== id || state.workspaceId !== row.workspaceId) return;
  return { state, d: parseGithubDirectory(row.workspaceId, row) };
}
async function authorized(tx: Tx, s: State, d: GithubDirectory | null) {
  if (!d || binding(d) !== s.binding || !enabled(s.workspaceId, d))
    return false;
  const [owner] = await tx
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(member(s.userId, s.workspaceId))
    .for("share");
  return !!owner;
}
async function claim(id: string) {
  return db.transaction(async (tx) => {
    const row = await locked(tx, id);
    if (!row) return;
    const { state: s, d } = row;
    if (s.lease && s.lease.until > Date.now()) return;
    try {
      if (!d || !(await authorized(tx, s, d))) throw Error();
      s.grant = await refreshSyncGrant(s.grant);
      s.lease = { id: randomUUID(), until: Date.now() + 90000 };
    } catch {
      delete s.lease;
      s.status = "error";
      s.lastRun = new Date().toISOString();
      await persist(tx, s);
      return;
    }
    await persist(tx, s);
    return { s, d, lease: s.lease.id };
  });
}
function blob(md: string) {
  return createHash("sha1")
    .update("blob " + Buffer.byteLength(md) + "\0")
    .update(md)
    .digest("hex");
}
async function notes(tx: Tx | typeof db, s: State) {
  return tx
    .select({
      id: document.id,
      title: document.title,
      updatedAt: document.updatedAt,
      contentMd: document.contentMd,
      identity: githubSource.identity,
      base: githubSource.blobSha,
    })
    .from(document)
    .leftJoin(githubSource, eq(document.id, githubSource.documentId))
    .where(
      and(
        eq(document.workspaceId, s.workspaceId),
        eq(document.folderId, s.folderId),
      ),
    )
    .orderBy(document.id);
}
type Note = Awaited<ReturnType<typeof notes>>[number];
function pathOf(n: Note, s: State, d: GithubDirectory) {
  if (!n.identity) return null;
  const [workspaceId, repo, branch, path] = JSON.parse(n.identity);
  return workspaceId === s.workspaceId &&
    repo === d.repositoryId &&
    branch === d.branch &&
    path.startsWith(prefix(d))
    ? (path as string)
    : null;
}
function filename(n: Note, d: GithubDirectory) {
  const slug = n.title
    .replace(/\.(md|markdown)$/i, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 55)
    .replace(/^-|-$/g, "");
  return (
    prefix(d) +
    (slug && slug !== "untitled" ? slug : "note-" + n.id.slice(0, 8)) +
    ".md"
  );
}

function revisionFor(
  s: State,
  n: Pick<Note, "id" | "identity" | "base" | "contentMd">,
  upstream: string,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        s.connectionId,
        s.folderId,
        s.binding,
        n.id,
        n.identity,
        n.base,
        blob(n.contentMd),
        upstream,
      ]),
    )
    .digest("hex");
}

async function prepare(s: State, d: GithubDirectory) {
  const { token } = s.grant;
  const tree = await syncTree(token, d);
  const remote = new Map(tree.files.map((f) => [f.path, f.blobSha]));
  const local = await notes(db, s);
  const mapped = new Map(local.map((n) => [pathOf(n, s, d), n]));
  const seen = new Set(s.seen);
  const needed = tree.files.filter(({ path, blobSha }) => {
    const n = mapped.get(path);
    if (!n) return !seen.has(path);
    if (n.base === blobSha || blob(n.contentMd) === blobSha) return false;
    return !s.blocked?.some(
      (b) => b.path === path && b.revision === revisionFor(s, n, blobSha),
    );
  });
  // Unreadable blobs should not block later files in a large directory.
  const retry = new Set(s.failedReads);
  needed.sort((a, b) => Number(retry.has(a.path)) - Number(retry.has(b.path)));
  const reads = new Map<string, string>();
  const merges = new Map<
    string,
    { revision: string } & ReturnType<typeof mergeMarkdown>
  >();
  const failed = new Set(
    needed.filter((f) => retry.has(f.path)).map((f) => f.path),
  );
  await Promise.all(
    needed.slice(0, 10).map(async ({ path, blobSha }) => {
      try {
        const incoming = await syncRead(token, d.repository, path, blobSha);
        reads.set(path, incoming);
        failed.delete(path);
        const n = mapped.get(path);
        if (n?.base && blob(n.contentMd) !== n.base) {
          const revision = revisionFor(s, n, blobSha);
          let outcome: ReturnType<typeof mergeMarkdown> = { result: null };
          try {
            // syncRead pins and verifies the exact Git blob, even after a rebase.
            const base = await syncRead(token, d.repository, path, n.base);
            outcome = mergeMarkdown(base, n.contentMd, incoming);
          } catch {
            // If the ancestor is unavailable, require an explicit human choice.
          }
          merges.set(path, { revision, ...outcome });
        }
      } catch {
        failed.add(path);
      }
    }),
  );
  return { remote, reads, merges, failed, head: tree.commitSha };
}

// Persist first-publication destinations before sending a mutation. If
// GitHub accepts it and the response is lost, recover the exact mapping
// from the next pinned tree even if the draft has since changed.
async function reserve(
  s: State,
  d: GithubDirectory,
  remote: Map<string, string>,
  lease: string,
) {
  const local = await notes(db, s);
  const intents = (s.intents ?? []).filter((i) => remote.has(i.path));
  const occupied = new Set([
    ...s.seen,
    ...remote.keys(),
    ...local.flatMap((n) => pathOf(n, s, d) ?? []),
  ]);
  for (const n of local) {
    if (intents.length >= 10) break;
    if (
      n.identity ||
      !n.contentMd.trim() ||
      Date.now() - n.updatedAt.getTime() < 5000 ||
      intents.some((i) => i.documentId === n.id)
    )
      continue;
    let path = filename(n, d);
    if (occupied.has(path))
      path = path.slice(0, -3) + "-" + n.id.slice(0, 8) + ".md";
    if (occupied.has(path)) continue;
    occupied.add(path);
    intents.push({ documentId: n.id, path, blobSha: blob(n.contentMd) });
  }
  if (!intents.length && !s.intents?.length) return;
  await db.transaction(async (tx) => {
    const row = await locked(tx, s.folderId);
    if (!row || row.state.lease?.id !== lease) throw Error();
    row.state.intents = intents;
    await persist(tx, row.state);
  });
}

async function updateBase(
  tx: Tx,
  documentId: string,
  blobSha: string,
  commitSha: string,
) {
  await tx
    .update(githubSource)
    .set({ blobSha, commitSha })
    .where(eq(githubSource.documentId, documentId));
}
// Caller holds the document and source row locks. Archive both originals
// before changing either the durable Yjs snapshot or the published base.
async function applyMarkdown(
  tx: Tx,
  s: State,
  doc: typeof document.$inferSelect,
  userId: string,
  upstream: string,
  result: string,
) {
  const before = {
    documentId: doc.id,
    title: doc.title,
    contentMd: doc.contentMd,
    updatedBy: doc.updatedBy,
  };
  await recordDocumentVersion(tx, before, true);
  if (result !== upstream)
    await recordDocumentVersion(
      tx,
      { ...before, contentMd: upstream, updatedBy: s.userId },
      true,
    );
  if (doc.contentMd !== result) {
    const ydocState = buildGithubSnapshot(doc, result);
    await tx
      .update(document)
      .set({
        contentMd: result,
        ydocState,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(document.id, doc.id));
    if (!s.notify.includes(doc.id)) s.notify.push(doc.id);
  }
  await recordDocumentVersion(
    tx,
    { ...before, contentMd: result, updatedBy: userId },
    true,
  );
}

const outdated =
  "The note or GitHub file changed. Reload both versions before resolving.";
const unavailable =
  "Could not load this conflict. Check sync access and reload the versions.";

async function reviewTarget(
  tx: Tx,
  userId: string,
  workspaceId: string,
  folderId: string,
  path: string,
) {
  const row = await locked(tx, folderId);
  if (
    !row?.d ||
    row.state.workspaceId !== workspaceId ||
    !row.state.conflicts.includes(path) ||
    !(await authorized(tx, row.state, row.d))
  )
    return;
  const { state: s, d } = row;
  const [owner] = await tx
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(member(userId, workspaceId))
    .for("share");
  const link = s.linked.find((l) => l.path === path);
  if (!owner || !link) return;
  const [current] = await tx
    .select()
    .from(document)
    .innerJoin(githubSource, eq(document.id, githubSource.documentId))
    .where(
      and(
        eq(document.id, link.documentId),
        eq(document.workspaceId, workspaceId),
        eq(document.folderId, folderId),
      ),
    )
    .for("update");
  if (!current) return;
  const { document: doc, github_source: source } = current;
  const identity = JSON.stringify([
    workspaceId,
    d.repositoryId,
    d.branch,
    path,
  ]);
  if (source.identity !== identity || source.repository !== d.repository)
    return;
  return { d, s, doc, source };
}

type ReviewFailure = { ok: false; error: string };
type Reviewed = {
  ok: true;
  local: string;
  remote: string;
  revision: string;
  problem?: string;
};

export async function reviewGithubConflict(
  userId: string,
  workspaceId: string,
  folderId: string,
  path: string,
  decision?: { revision: string; contentMd: string },
): Promise<ReviewFailure | Reviewed> {
  const stale = { ok: false, error: outdated } as const;
  const failure = { ok: false, error: unavailable } as const;
  if (!isUuid(workspaceId) || !isUuid(folderId) || typeof path !== "string")
    return failure;
  if (decision) {
    const { contentMd, revision } = decision;
    const invalid = {
      ok: false,
      error:
        "Use valid Markdown up to 512 KiB, then reload versions and try again.",
    } as const;
    if (
      typeof contentMd !== "string" ||
      typeof revision !== "string" ||
      Buffer.byteLength(contentMd) > MAX_MARKDOWN_BYTES
    )
      return invalid;
    const form = new FormData();
    form.set("file", new File([contentMd], "resolution.md"));
    const checked = await readMarkdownFile(form);
    if (!checked.ok || checked.contentMd !== contentMd) return invalid;
  }
  try {
    // Never wait for GitHub under a document lock. The regular worker
    // rotates expiring credentials. Reject stopped/rebound connections.
    const target = await db.transaction(async (tx) => {
      const t = await reviewTarget(tx, userId, workspaceId, folderId, path);
      if (!t) return;
      return {
        token: t.s.grant.token,
        d: t.d,
        binding: t.s.binding,
        connectionId: t.s.connectionId,
      };
    });
    if (!target) return stale;
    const tree = await syncTree(target.token, target.d);
    const upstream = tree.files.find((f) => f.path === path)?.blobSha;
    if (!upstream) return stale;
    const remote = await syncRead(
      target.token,
      target.d.repository,
      path,
      upstream,
    );
    const result = await db.transaction(async (tx) => {
      const t = await reviewTarget(tx, userId, workspaceId, folderId, path);
      if (!t) return;
      const { doc, source, s } = t;
      if (
        s.binding !== target.binding ||
        s.connectionId !== target.connectionId ||
        s.grant.token !== target.token ||
        upstream === source.blobSha ||
        blob(doc.contentMd) === source.blobSha ||
        remote === doc.contentMd
      )
        return;
      const revision = revisionFor(
        s,
        {
          id: doc.id,
          base: source.blobSha,
          identity: source.identity,
          contentMd: doc.contentMd,
        },
        upstream,
      );
      if (decision) {
        if (revision !== decision.revision) return;
        if (s.lease && s.lease.until > Date.now())
          return { busy: true } as const;
        // Fence off an expired worker before it can publish an old plan.
        delete s.lease;
        await applyMarkdown(tx, s, doc, userId, remote, decision.contentMd);
        await updateBase(tx, doc.id, upstream, tree.commitSha);
        s.conflicts = s.conflicts.filter((p) => p !== path);
        s.blocked = s.blocked?.filter((b) => b.path !== path);
        s.status = s.conflicts.length ? "conflict" : "pending";
        await persist(tx, s);
      }
      return {
        docId: doc.id,
        local: doc.contentMd,
        revision,
        problem: s.blocked?.find(
          (b) => b.path === path && b.revision === revision,
        )?.problem,
      };
    });
    if (!result) return stale;
    if ("busy" in result)
      return {
        ok: false,
        error:
          "A sync is running. Reload versions in a moment before applying again.",
      };
    // The persisted notification is retried by the worker on failure.
    if (decision && decision.contentMd !== result.local)
      await notifyGithubRooms([result.docId]).catch(() => {});
    return {
      ok: true,
      local: result.local,
      remote,
      revision: result.revision,
      problem: result.problem,
    };
  } catch {
    return failure;
  }
}

async function reconcile(
  tx: Tx,
  s: State,
  d: GithubDirectory,
  plan: Awaited<ReturnType<typeof prepare>>,
) {
  const { workspaceId, userId, folderId } = s;
  const { remote, reads, failed, head } = plan;
  const local = await notes(tx, s);
  const links = new Map<string, string>();
  const seen = new Set(s.seen);
  const conflicts = new Set<string>();
  const blocked: NonNullable<State["blocked"]> = [];
  const writes: {
    path: string;
    contentMd: string;
    id: string;
    identity: string | null;
  }[] = [];
  let pending = false;
  for (const n of local) {
    const path = pathOf(n, s, d);
    if (!path) continue;
    links.set(path, n.id);
    seen.add(path);
    const upstream = remote.get(path);
    const hash = blob(n.contentMd);
    if (upstream === n.base && hash === upstream) continue;
    if (!upstream) {
      conflicts.add(path);
      continue;
    }
    if (upstream === n.base) {
      if (Buffer.byteLength(n.contentMd) > MAX_MARKDOWN_BYTES) {
        conflicts.add(path);
        continue;
      }
      if (writes.length >= 10 || Date.now() - n.updatedAt.getTime() < 5000) {
        pending = true;
        continue;
      }
      writes.push({ ...n, path });
      continue;
    }
    const incoming = reads.get(path);
    let contentMd = incoming;
    if (hash !== upstream && hash !== n.base) {
      const revision = revisionFor(s, n, upstream);
      const merge = plan.merges.get(path);
      const prior = s.blocked?.find(
        (b) => b.path === path && b.revision === revision,
      );
      if (prior || (merge?.revision === revision && merge.result === null)) {
        conflicts.add(path);
        blocked.push(prior ?? { path, revision, problem: merge?.problem });
        continue;
      }
      // The editor may have changed since prepare(), or this path may
      // still be waiting for a read slot. Never apply an unreviewed blob.
      if (
        merge?.revision !== revision ||
        merge.result === null ||
        incoming === undefined ||
        Date.now() - n.updatedAt.getTime() < 5000
      ) {
        pending = true;
        continue;
      }
      contentMd = merge.result;
    }
    if (hash !== upstream && contentMd === undefined) {
      pending = true;
      continue;
    }
    const [current] = await tx
      .select()
      .from(document)
      .innerJoin(githubSource, eq(document.id, githubSource.documentId))
      .where(eq(document.id, n.id))
      .for("update");
    if (
      !current ||
      current.document.folderId !== folderId ||
      current.document.workspaceId !== workspaceId ||
      current.github_source.identity !== n.identity ||
      current.document.contentMd !== n.contentMd ||
      current.github_source.blobSha !== n.base
    ) {
      pending = true;
      continue;
    }
    if (
      hash !== upstream &&
      contentMd !== undefined &&
      incoming !== undefined
    ) {
      await applyMarkdown(tx, s, current.document, userId, incoming, contentMd);
      // The new base is what GitHub actually contains. If the merged
      // draft differs, the next pass publishes it with the normal head guard.
      if (contentMd !== incoming) pending = true;
    }
    await updateBase(tx, n.id, upstream, head);
  }
  const recovered = new Set<string>();
  for (const intent of s.intents ?? []) {
    const { path, documentId, blobSha } = intent;
    if (!remote.has(path) || links.has(path)) continue;
    const note = local.find((n) => n.id === documentId && !n.identity);
    if (!note || remote.get(path) !== blobSha) {
      conflicts.add(path);
      seen.add(path);
      recovered.add(documentId);
      continue;
    }
    const target = await lockDestination(tx, userId, workspaceId, {
      ...d,
      path,
    });
    if (!target) throw Error();
    const [doc] = await tx
      .select({ id: document.id })
      .from(document)
      .where(and(eq(document.id, documentId), eq(document.folderId, folderId)))
      .for("update");
    if (!doc) throw Error();
    await tx.insert(githubSource).values({
      documentId,
      identity: target.identity,
      repository: d.repository,
      blobSha,
      commitSha: head,
    });
    links.set(path, documentId);
    seen.add(path);
    recovered.add(documentId);
    if (blob(note.contentMd) !== blobSha) pending = true;
  }
  for (const [path, blobSha] of remote) {
    if (links.has(path)) continue;
    if (seen.has(path)) {
      conflicts.add(path);
      continue;
    }
    const contentMd = reads.get(path);
    if (contentMd === undefined) {
      pending = true;
      continue;
    }
    const result = await importFile(
      tx,
      userId,
      workspaceId,
      {
        ...d,
        path,
        blobSha,
        commitSha: head,
        contentMd,
        title: path
          .split("/")
          .at(-1)!
          .replace(/\.(md|markdown)$/i, ""),
      },
      folderId,
    );
    if (!result?.created) {
      conflicts.add(path);
      seen.add(path);
      continue;
    }
    links.set(path, result.documentId);
    seen.add(path);
  }
  for (const n of local) {
    if (n.identity || !n.contentMd.trim() || recovered.has(n.id)) continue;
    const intent = s.intents?.find((i) => i.documentId === n.id);
    if (
      !intent ||
      writes.length >= 10 ||
      blob(n.contentMd) !== intent.blobSha ||
      Date.now() - n.updatedAt.getTime() < 5000
    ) {
      pending = true;
      continue;
    }
    const path = intent.path;
    if (
      remote.has(path) ||
      seen.has(path) ||
      Buffer.byteLength(n.contentMd) > MAX_MARKDOWN_BYTES
    ) {
      conflicts.add(path);
      continue;
    }
    writes.push({ ...n, path });
  }
  delete s.intents;
  // Lock each outbound draft only for the conditional commit. A competing
  // manual publication, move or edit invalidates the plan.
  const additions = new Map<string, string>();
  for (const w of writes.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (!w.identity) {
      const target = await lockDestination(tx, userId, workspaceId, {
        ...d,
        path: w.path,
      });
      if (!target) throw Error();
      const [taken] = await tx
        .select({ id: githubSource.id })
        .from(githubSource)
        .where(eq(githubSource.identityLookup, target.digest));
      if (taken) throw Error();
      additions.set(w.id, target.identity);
    }
    const [doc] = await tx
      .select()
      .from(document)
      .where(eq(document.id, w.id))
      .for("update");
    const [link] = await tx
      .select()
      .from(githubSource)
      .where(eq(githubSource.documentId, w.id))
      .for("update");
    if (
      !doc ||
      doc.folderId !== folderId ||
      doc.workspaceId !== workspaceId ||
      doc.contentMd !== w.contentMd ||
      (link?.identity ?? null) !== w.identity ||
      (link && link.blobSha !== remote.get(w.path))
    )
      throw Error();
  }
  if (writes.length) {
    const commitSha = await syncCommit(
      s.grant.token,
      d,
      head,
      writes.map(({ path, contentMd }) => ({ path, contentMd })),
    );
    for (const w of writes) {
      const blobSha = blob(w.contentMd);
      if (w.identity) await updateBase(tx, w.id, blobSha, commitSha);
      else
        await tx.insert(githubSource).values({
          documentId: w.id,
          identity: additions.get(w.id)!,
          repository: d.repository,
          blobSha,
          commitSha,
        });
      seen.add(w.path);
      links.set(w.path, w.id);
    }
  }
  s.failedReads = [...failed];
  s.seen = [...seen];
  s.linked = Array.from(links, ([path, documentId]) => ({ path, documentId }));
  s.conflicts = [...conflicts];
  s.blocked = blocked;
  s.status = failed.size
    ? "error"
    : conflicts.size
      ? "conflict"
      : pending
        ? "pending"
        : "active";
}
async function runFolder(id: string) {
  const job = await claim(id);
  if (!job) return;
  const { s, d, lease } = job;
  let ok = false;
  try {
    const plan = await prepare(s, d);
    await reserve(s, d, plan.remote, lease);
    const notify = await db.transaction(async (tx) => {
      const row = await locked(tx, id);
      if (
        !row ||
        row.state.lease?.id !== lease ||
        !(await authorized(tx, row.state, row.d))
      )
        throw Error();
      await reconcile(tx, row.state, d, plan);
      await persist(tx, row.state);
      return row.state.notify;
    });
    if (notify.length) await notifyGithubRooms(notify);
    ok = true;
  } catch {
    // Keep errors and provider responses out of the client and logs.
  }
  await db.transaction(async (tx) => {
    const row = await locked(tx, id);
    if (!row || row.state.lease?.id !== lease) return;
    const state = row.state;
    delete state.lease;
    state.lastRun = new Date().toISOString();
    if (ok) state.notify = [];
    else state.status = "error";
    await persist(tx, state);
  });
}
// Give each workspace one turn before a second folder from any workspace.
// Rank by the last service time so a backlog in one tenant cannot crowd
// others out of the bounded queue. Only IDs leave PostgreSQL here.
export async function runGithubSync() {
  const deadline = Date.now() + 35_000;
  const queue = await db.execute<{ id: string; workspaceId: string }>(sql`
    WITH ranked AS (
      SELECT id, workspace_id, updated_at,
        row_number() OVER (PARTITION BY workspace_id ORDER BY updated_at, id) AS turn,
        max(updated_at) OVER (PARTITION BY workspace_id) AS serviced
      FROM ${folder}
      WHERE github_sync IS NOT NULL
    )
    SELECT id, workspace_id AS "workspaceId"
    FROM ranked
    ORDER BY turn, serviced, updated_at, id
    LIMIT 96
  `);
  const active = new Set<string>();
  async function worker() {
    while (Date.now() < deadline) {
      const index = queue.findIndex((row) => !active.has(row.workspaceId));
      if (index < 0) return;
      const [{ id, workspaceId }] = queue.splice(index, 1);
      active.add(workspaceId);
      try {
        await runFolder(id);
      } catch {
        // A broken connection must not starve other workspaces. Advance
        // its turn even if the encrypted record could not be read.
        console.error(JSON.stringify({ event: "github_sync_folder_failed" }));
        await db
          .update(folder)
          .set({ updatedAt: new Date() })
          .where(and(eq(folder.id, id), isNotNull(folder.githubSync)));
      } finally {
        active.delete(workspaceId);
      }
    }
  }
  // Keep database capacity available for interactive editing. No two
  // folders in this pass race on the same workspace's branch or mappings.
  await Promise.all([worker(), worker(), worker()]);
}
