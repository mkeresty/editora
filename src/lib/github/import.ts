import {
  markdownFileError,
  MAX_MARKDOWN_BYTES,
  readMarkdownFile,
} from "@/features/documents/markdown-file";

type ImportInput = { repository: string; path: string; branch?: string };
type DirectoryInput = {
  repository: string;
  directory: string;
  branch?: string;
};
type GitHubObject = Record<string, unknown>;
type Get = (path: string) => Promise<GitHubObject>;

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REPOSITORY =
  /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/i;
const ACCESS_ERROR =
  "Check that the GitHub App is installed and can read this repository.";
const RESPONSE_ERROR = "GitHub returned an unexpected response. Try again.";

/** Only these messages may cross the Server Action boundary. */
export class GitHubImportError extends Error {}

function requireValue(
  condition: unknown,
  message = RESPONSE_ERROR,
): asserts condition {
  if (!condition) throw new GitHubImportError(message);
}

function object(value: unknown): GitHubObject {
  requireValue(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as GitHubObject;
}

function sha(value: unknown) {
  requireValue(typeof value === "string" && /^[a-f0-9]{40}$/.test(value));
  return value;
}

function id(value: unknown) {
  requireValue(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
  );
  return String(value);
}

function checkBranch(branch: unknown): asserts branch is string {
  requireValue(
    typeof branch === "string" &&
      branch.length > 0 &&
      Buffer.byteLength(branch) <= 255 &&
      !/[\p{Cc}\s~^:?*\[\\]/u.test(branch) &&
      !branch.startsWith("-") &&
      !branch.includes("..") &&
      !branch.includes("@{") &&
      branch !== "@" &&
      !branch.endsWith(".") &&
      branch
        .split("/")
        .every(
          (part) => part && !part.startsWith(".") && !part.endsWith(".lock"),
        ),
    "Enter a valid GitHub branch name.",
  );
}

export function checkInput(
  { repository, path, branch }: ImportInput,
  directory: boolean,
) {
  requireValue(
    typeof repository === "string" &&
      REPOSITORY.test(repository) &&
      ![".", ".."].includes(repository.split("/")[1]),
    "Enter a GitHub repository as owner/name.",
  );
  if (branch !== undefined) checkBranch(branch);
  if (directory && path === "") return [];
  const parts = checkPath(path);
  if (directory) {
    requireValue(
      parts.length < 16,
      "Choose a directory within 15 segments of the repository root.",
    );
  } else {
    const error = markdownFileError(new File([], parts[parts.length - 1]));
    if (error) throw new GitHubImportError(error);
  }
  return parts;
}

function checkPath(path: string) {
  requireValue(
    typeof path === "string" &&
      Buffer.byteLength(path) <= 1024 &&
      !/[\p{Cc}\\]/u.test(path) &&
      !/%(?:2e|2f|5c)/i.test(path),
    "Enter a repository-relative Markdown path.",
  );
  const parts = path.split("/");
  requireValue(
    parts.length <= 16 &&
      parts.every(
        (part) =>
          part &&
          part !== "." &&
          part !== ".." &&
          !/^(?:\.git|git~1)[. ]*$/i.test(part) &&
          Buffer.byteLength(part) <= 255,
      ),
    "Choose a Markdown file within 16 path segments of the repository root.",
  );
  return parts;
}

// Bound decompressed bytes even if Content-Length is missing or incorrect.
export async function readResponse(response: Response) {
  if (response.status !== 200 || response.redirected || !response.body) {
    await response.body?.cancel();
    if (response.status === 401)
      throw new GitHubImportError("Reconnect GitHub and try again.");
    if (response.status === 403) throw new GitHubImportError(ACCESS_ERROR);
    if (response.status === 404)
      throw new GitHubImportError(
        "Check the GitHub repository, branch and file path.",
      );
    if (response.status === 429)
      throw new GitHubImportError("GitHub is busy. Try again later.");
    throw new GitHubImportError(RESPONSE_ERROR);
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) {
        await reader.cancel();
        throw new GitHubImportError(
          "The GitHub response is too large to import safely.",
        );
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return object(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, offset),
      ),
    ),
  );
}

// Construct page paths ourselves. Neither a Link header nor a JSON URL may
// redirect a bearer token outside the fixed GitHub API origin.
async function* list(
  get: Get,
  path: string,
  key: "installations" | "repositories",
) {
  let seen = 0;
  for (let page = 1; page <= 5; page++) {
    const data = await get(path + "?per_page=100&page=" + page);
    const items = data[key];
    const total = data.total_count;
    requireValue(
      Array.isArray(items) &&
        items.length <= 100 &&
        typeof total === "number" &&
        Number.isSafeInteger(total) &&
        total >= 0,
    );
    for (const item of items) yield object(item);
    seen += items.length;
    if (seen >= total) return;
    requireValue(items.length > 0);
  }
  throw new GitHubImportError(
    "GitHub returned too many results. Limit the app's repository access and try again.",
  );
}

async function authorize(get: Get, repository: string, requireWrite: boolean) {
  const name = repository.toLowerCase();
  const owner = name.split("/")[0];
  for await (const installation of list(
    get,
    "/user/installations",
    "installations",
  )) {
    if (!installation.account || installation.suspended_at) continue;
    const login = object(installation.account).login;
    if (typeof login !== "string" || login.toLowerCase() !== owner) continue;
    const path = "/user/installations/" + id(installation.id) + "/repositories";
    for await (const repo of list(get, path, "repositories")) {
      if (
        typeof repo.full_name !== "string" ||
        repo.full_name.toLowerCase() !== name
      )
        continue;
      requireValue(!repo.disabled, ACCESS_ERROR);
      if (requireWrite) {
        // A user access token is bounded by both the installation grant
        // and the authorizing user's rights on this particular repository.
        requireValue(
          !repo.archived &&
            object(installation.permissions).contents === "write" &&
            object(repo.permissions).push === true,
          "Check that the publisher and its owner can write this repository.",
        );
      }
      return {
        repository: repo.full_name,
        repositoryId: id(repo.id),
        defaultBranch: repo.default_branch,
      };
    }
    break;
  }
  throw new GitHubImportError(ACCESS_ERROR);
}

/**
 * The Contents API can follow symlinks. Instead, resolve the exact branch tip
 * once and walk its immutable Git tree one segment at a time. No untrusted
 * path component gets interpolated into an API endpoint.
 */
async function lookupPath(
  get: Get,
  root: string,
  branch: string,
  parts: string[],
): Promise<{ commitSha: string; item: GitHubObject | null }> {
  const tip = await get(root + "/branches/" + encodeURIComponent(branch));
  requireValue(tip.name === branch);
  const commit = object(tip.commit);
  const commitSha = sha(commit.sha);
  let treeSha = sha(object(object(commit.commit).tree).sha);
  if (!parts.length)
    return {
      commitSha,
      item: { type: "tree", mode: "040000", sha: treeSha },
    };
  for (const [index, segment] of parts.entries()) {
    const tree = await get(root + "/git/trees/" + treeSha);
    requireValue(
      tree.sha === treeSha &&
        Array.isArray(tree.tree) &&
        tree.truncated === false,
    );
    const entry = tree.tree.find((item) => {
      const path = object(item).path;
      requireValue(typeof path === "string" && path && !path.includes("/"));
      return path === segment;
    });
    // Only a complete pinned tree can prove absence. A missing directory
    // also proves the remaining path is new. Never interpret a 404 this way.
    if (!entry) return { commitSha, item: null };
    const item = object(entry);
    if (index < parts.length - 1) {
      requireValue(
        item.type === "tree" && item.mode === "040000",
        "Choose a path without symlinks or submodules.",
      );
      treeSha = sha(item.sha);
      continue;
    }
    return { commitSha, item };
  }
  throw new GitHubImportError(RESPONSE_ERROR);
}

function githubReader(token: string): Get {
  requireValue(
    typeof token === "string" && /^[!-~]{1,4096}$/.test(token),
    "Reconnect GitHub and try again.",
  );
  const deadline = AbortSignal.timeout(20_000);
  const get: Get = async (path) => {
    const response = await fetch("https://api.github.com" + path, {
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(7_000)]),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token,
        "User-Agent": "Editorial-sh-import",
        "X-GitHub-Api-Version": "2026-03-10",
      },
    });
    return readResponse(response);
  };
  return get;
}

async function inspectPath(
  token: string,
  input: ImportInput,
  directory = false,
  requireWrite = false,
) {
  const parts = checkInput(input, directory);
  const get = githubReader(token);
  const { repositoryId, repository, defaultBranch } = await authorize(
    get,
    input.repository,
    requireWrite,
  );
  const branch = input.branch ?? defaultBranch;
  checkBranch(branch);
  const root = "/repos/" + repository;
  const { commitSha, item } = await lookupPath(get, root, branch, parts);
  const source = {
    repositoryId,
    repository,
    path: input.path,
    branch,
    commitSha,
  };
  return { source, get, root, item, parts };
}

// Walk only to the selected subtree before requesting a recursive listing.
// No sibling directory contents or file bodies are fetched for the browser.
export async function githubDirectoryTree(
  token: string,
  input: DirectoryInput,
  requireWrite: boolean,
) {
  const { repository, branch, directory } = input;
  const { source, item, get, root } = await inspectPath(
    token,
    { repository, branch, path: directory },
    true,
    requireWrite,
  );
  requireValue(
    item?.type === "tree" && item.mode === "040000",
    "Choose an existing GitHub directory without symlinks or submodules.",
  );
  const treeSha = sha(item.sha);
  const tree = await get(root + "/git/trees/" + treeSha + "?recursive=1");
  requireValue(tree.sha === treeSha && Array.isArray(tree.tree));
  requireValue(
    tree.truncated === false,
    "GitHub did not return a complete listing. Choose a smaller directory.",
  );

  return { source, entries: tree.tree.map(object) };
}

export async function listGithubDirectory(
  token: string,
  input: DirectoryInput,
  regularOnly = false,
) {
  try {
    const { directory } = input;
    const { source, entries } = await githubDirectoryTree(token, input, false);
    const files = new Set<string>();
    for (const file of entries) {
      if (
        file.type !== "blob" ||
        (file.mode !== "100644" && (regularOnly || file.mode !== "100755"))
      )
        continue;
      requireValue(
        typeof file.path === "string" &&
          typeof file.size === "number" &&
          Number.isSafeInteger(file.size) &&
          file.size >= 0,
      );
      if (file.size > MAX_MARKDOWN_BYTES) continue;
      const filename = file.path.split("/").at(-1)!;
      if (markdownFileError(new File([], filename))) continue;
      const path = directory ? directory + "/" + file.path : file.path;
      checkPath(path);
      requireValue(!files.has(path));
      files.add(path);
      requireValue(
        files.size < 500,
        "Choose a smaller directory with fewer than 500 Markdown files.",
      );
    }
    return {
      repositoryId: source.repositoryId,
      repository: source.repository,
      branch: source.branch,
      directory,
      commitSha: source.commitSha,
      files: [...files].sort(),
    };
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError(
      "Could not list the GitHub directory. Try again.",
    );
  }
}

export async function inspectNewGithubPath(token: string, input: ImportInput) {
  try {
    const { source, item } = await inspectPath(token, input);
    requireValue(
      item === null,
      "That path already exists on GitHub. Choose another path or import the existing file.",
    );
    return { ...source, blobSha: null };
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError(
      "Could not check the destination on GitHub. Try again.",
    );
  }
}

async function readBlob(
  get: Get,
  root: string,
  blobSha: string,
  filename: string,
  size?: number,
) {
  const blob = await get(root + "/git/blobs/" + blobSha);
  requireValue(
    blob.sha === blobSha &&
      typeof blob.size === "number" &&
      blob.size <= MAX_MARKDOWN_BYTES &&
      (size === undefined || size === blob.size) &&
      blob.encoding === "base64" &&
      typeof blob.content === "string",
  );
  const encoded = blob.content.replace(/[\r\n]/g, "");
  const bytes = Buffer.from(encoded, "base64");
  requireValue(
    bytes.length === blob.size && bytes.toString("base64") === encoded,
  );
  const form = new FormData();
  form.set("file", new File([bytes], filename));
  const file = await readMarkdownFile(form);
  if (!file.ok) throw new GitHubImportError(file.error);
  return file;
}

// Called with a blob from the authorized immutable tree. No untrusted path
// is interpolated into the request, and the response must echo the exact SHA.
export async function readPinnedMarkdown(
  token: string,
  repository: string,
  path: string,
  blobSha: string,
) {
  const parts = checkInput({ repository, path }, false);
  return readBlob(
    githubReader(token),
    "/repos/" + repository,
    sha(blobSha),
    parts.at(-1)!,
  );
}

export async function readGithubMarkdown(
  token: string,
  input: ImportInput,
  forPublish: boolean | "direct" = false,
) {
  try {
    const { source, get, root, item, parts } = await inspectPath(
      token,
      input,
      false,
      forPublish === "direct",
    );
    requireValue(
      item,
      "No Markdown file was found at that path on this branch.",
    );
    requireValue(
      item.type === "blob" &&
        (item.mode === "100644" || item.mode === "100755"),
      "Choose a regular Markdown file. Symlinks and submodules cannot be imported.",
    );
    requireValue(
      typeof item.size === "number" &&
        Number.isSafeInteger(item.size) &&
        item.size >= 0,
    );
    requireValue(
      item.size <= MAX_MARKDOWN_BYTES,
      "Choose a Markdown file up to 512 KiB.",
    );
    const blobSha = sha(item.sha);
    const { size, mode } = item;
    if (forPublish && mode !== "100644")
      throw new GitHubImportError("Publishing executable files is disabled.");
    const file = await readBlob(get, root, blobSha, parts.at(-1)!, size);
    return {
      ...source,
      blobSha,
      contentMd: file.contentMd,
      title: file.title,
    };
  } catch (error) {
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError(
      "Could not read the Markdown file from GitHub. Try again.",
    );
  }
}
