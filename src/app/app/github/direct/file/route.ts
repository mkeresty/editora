import {
  MAX_MARKDOWN_BYTES,
  readMarkdownFile,
} from "@/features/documents/markdown-file";
import { getGithubToken, githubConfig, githubOwner } from "@/lib/github/auth";
import {
  checkInput,
  GitHubImportError,
  listGithubDirectory,
  readGithubMarkdown,
} from "@/lib/github/import";
import {
  commitGithubFile,
  GithubRefChanged,
  resolveGithubRef,
} from "@/lib/github/publish";
import { isUuid } from "@/lib/workspaces/access";

function reply(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function conflict() {
  return reply(
    {
      error:
        "The file or branch changed on GitHub. Review the latest version before saving.",
    },
    409,
  );
}

// Bound the JSON envelope even without Content-Length. A UTF-16 code unit
// can occupy up to six bytes when JSON-escaped.
async function parse(request: Request) {
  const limit = MAX_MARKDOWN_BYTES * 6 + 16_384;
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  await request.body.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > limit) throw new Error();
        chunks.push(chunk);
      },
    }),
    { signal: AbortSignal.timeout(10_000) },
  );
  const input: Record<string, unknown> | null = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  if (
    !input ||
    !isUuid(input.workspaceId) ||
    typeof input.repository !== "string" ||
    typeof input.path !== "string" ||
    typeof input.branch !== "string" ||
    (input.action !== "list" &&
      input.action !== "read" &&
      input.action !== "save")
  )
    return null;
  const { workspaceId, repository, branch, path, action, sha, markdown } =
    input;
  const parts = checkInput({ repository, branch, path }, action === "list");
  if (action === "save") {
    if (
      typeof sha !== "string" ||
      !/^[a-f0-9]{40}$/.test(sha) ||
      typeof markdown !== "string" ||
      Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES
    )
      return null;
    const form = new FormData();
    form.set("file", new File([markdown], parts.at(-1)!));
    const file = await readMarkdownFile(form);
    if (!file.ok || file.contentMd !== markdown) return null;
    return {
      workspaceId,
      repository,
      branch,
      path,
      action: "save" as const,
      sha,
      markdown,
    };
  }
  return {
    workspaceId,
    repository,
    branch,
    path,
    action,
  } as const;
}

// Access cookies are intentionally restricted to /app/github. File bodies
// are transient here and never enter the workspace import or sync pipeline.
export async function POST(request: Request) {
  const config = githubConfig();
  if (
    !config ||
    request.headers.get("origin") !== config.callback.origin ||
    new URL(request.url).origin !== config.callback.origin
  )
    return reply({ error: "GitHub access denied." }, 403);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return reply({ error: "Expected JSON." }, 415);
  const input = await parse(request).catch(() => null);
  if (!input)
    return reply(
      {
        error:
          "Check the repository, branch and path. Use UTF-8 Markdown up to 512 KiB.",
      },
      400,
    );
  const { workspaceId, repository, branch, path, action } = input;
  try {
    const account = await githubOwner(workspaceId);
    if (account.status !== 200)
      return reply(
        { error: "Workspace owner access required." },
        account.status,
      );
    const token = await getGithubToken(
      account.owner.userId,
      workspaceId,
      action === "save",
    );
    if (!token)
      return reply(
        {
          error:
            action === "save"
              ? "Reconnect the GitHub publisher."
              : "Reconnect the GitHub reader.",
        },
        401,
      );
    if (action === "list") {
      const { files } = await listGithubDirectory(
        token,
        { repository, branch, directory: path },
        true,
      );
      return reply({ files });
    }
    const remote = await readGithubMarkdown(
      token,
      { repository, branch, path },
      action === "save" ? "direct" : true,
    );
    if (action === "read")
      return reply({ markdown: remote.contentMd, sha: remote.blobSha });
    if (remote.blobSha !== input.sha) return conflict();
    if (remote.contentMd === input.markdown)
      return reply({ sha: remote.blobSha });
    const ref = await resolveGithubRef(token, remote);
    const result = await commitGithubFile(token, remote, ref, input.markdown);
    return reply({ sha: result.blobSha });
  } catch (error) {
    if (error instanceof GithubRefChanged) return conflict();
    if (error instanceof GitHubImportError)
      return reply({ error: error.message }, 422);
    return reply(
      {
        error:
          "Could not verify the GitHub request. Check GitHub before retrying.",
      },
      502,
    );
  }
}
