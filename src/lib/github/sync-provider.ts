import { createHash } from "node:crypto";

import {
  MAX_MARKDOWN_BYTES,
  markdownFileError,
  readMarkdownFile,
} from "@/features/documents/markdown-file";
import {
  checkInput,
  githubDirectoryTree,
  GitHubImportError,
  readPinnedMarkdown,
} from "./import";
import { graphql, resolveGithubRef } from "./publish";

type Source = {
  repository: string;
  repositoryId: string;
  branch: string;
  directory: string;
};
type Change = { path: string; contentMd: string };
const oid = /^[a-f0-9]{40}$/;
const invalid =
  "Could not verify the GitHub folder. Check access and try again.";
const stale = "The GitHub branch changed. Sync again before committing.";
const unsafe = "Choose regular Markdown files inside the connected folder.";

function check(condition: unknown, message = invalid): asserts condition {
  if (!condition) throw new GitHubImportError(message);
}

function checkParents(path: string, blocked: Set<string>) {
  for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
    check(!blocked.has(path.slice(0, i)), unsafe);
  }
}

// Keep unsupported entries in the collision checks. A skipped symlink or
// executable must never look like a vacant path when creating a new note.
async function snapshot(token: string, source: Source) {
  const { source: actual, entries } = await githubDirectoryTree(
    token,
    source,
    true,
  );
  check(
    actual.repository === source.repository &&
      actual.repositoryId === source.repositoryId &&
      actual.branch === source.branch,
  );
  const seen = new Set<string>();
  const blocked = new Set<string>();
  const eligible = new Map<string, string>();
  for (const entry of entries) {
    check(typeof entry.path === "string" && entry.path);
    const path = source.directory
      ? source.directory + "/" + entry.path
      : entry.path;
    check(!seen.has(path));
    seen.add(path);
    if (entry.type === "tree" && entry.mode === "040000") continue;
    blocked.add(path);
    if (
      entry.type !== "blob" ||
      entry.mode !== "100644" ||
      markdownFileError(new File([], path.split("/").at(-1)!))
    )
      continue;
    checkInput({ ...source, path }, false);
    check(
      typeof entry.size === "number" &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0,
    );
    if (entry.size > MAX_MARKDOWN_BYTES) continue;
    check(typeof entry.sha === "string" && oid.test(entry.sha));
    eligible.set(path, entry.sha);
    check(
      eligible.size < 500,
      "Choose a smaller directory with fewer than 500 Markdown files.",
    );
  }
  const files = [...eligible.keys()].sort().map((path) => {
    checkParents(path, blocked);
    return { path, blobSha: eligible.get(path)! };
  });
  return { commitSha: actual.commitSha, files, seen, blocked, eligible };
}

export async function syncTree(token: string, source: Source) {
  try {
    const { commitSha, files } = await snapshot(token, source);
    return { commitSha, files };
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError(invalid);
  }
}

export async function syncRead(
  token: string,
  repository: string,
  path: string,
  blobSha: string,
) {
  try {
    const { contentMd } = await readPinnedMarkdown(
      token,
      repository,
      path,
      blobSha,
    );
    const digest = createHash("sha1")
      .update("blob " + Buffer.byteLength(contentMd) + "\0")
      .update(contentMd)
      .digest("hex");
    check(digest === blobSha);
    return contentMd;
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError("Could not verify the GitHub file. Try again.");
  }
}

export async function syncCommit(
  token: string,
  source: Source,
  commitSha: string,
  changes: Change[],
) {
  try {
    check(oid.test(commitSha) && changes.length > 0 && changes.length <= 10);
    const paths = new Set<string>();
    const additions = [];
    for (const { path, contentMd } of changes) {
      const parts = checkInput({ ...source, path }, false);
      check(
        !paths.has(path) &&
          (!source.directory || path.startsWith(source.directory + "/")),
        unsafe,
      );
      paths.add(path);
      check(
        typeof contentMd === "string" &&
          Buffer.byteLength(contentMd) <= MAX_MARKDOWN_BYTES,
        unsafe,
      );
      const form = new FormData();
      form.set("file", new File([contentMd], parts.at(-1)!));
      const file = await readMarkdownFile(form);
      check(file.ok && file.contentMd === contentMd, unsafe);
      additions.push({
        path,
        contents: Buffer.from(contentMd).toString("base64"),
      });
    }
    for (const path of paths) checkParents(path, paths);
    const tree = await snapshot(token, source);
    check(tree.commitSha === commitSha, stale);
    for (const path of paths) {
      check(!tree.seen.has(path) || tree.eligible.has(path), unsafe);
      checkParents(path, tree.blocked);
    }
    check(
      new Set([...tree.eligible.keys(), ...paths]).size < 500,
      "Choose a smaller directory with fewer than 500 Markdown files.",
    );
    const id = await resolveGithubRef(token, { ...source, commitSha });
    // Ref ID prevents repository substitution. expectedHeadOid closes the
    // race with external commits between the pinned snapshot and this write.
    const data = (await graphql(
      token,
      `
        mutation SyncMarkdown($input: CreateCommitOnBranchInput!) {
          createCommitOnBranch(input: $input) {
            commit {
              oid
            }
          }
        }
      `,
      {
        input: {
          branch: { id },
          expectedHeadOid: commitSha,
          message: { headline: "Sync Markdown from Editora" },
          fileChanges: { additions },
        },
      },
    )) as { createCommitOnBranch?: { commit?: { oid?: string } } };
    const result = data.createCommitOnBranch?.commit?.oid;
    if (typeof result !== "string" || !oid.test(result) || result === commitSha)
      throw new Error();
    return result;
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError(
      "Could not confirm the GitHub commit. Check the branch before retrying.",
    );
  }
}
