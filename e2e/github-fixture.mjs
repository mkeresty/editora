// Installed via NODE_OPTIONS only in the local Playwright app process. Keep
// the real request, encryption and permission paths, with no external writes.
import { createHash } from "node:crypto";

if (
  process.env.GITHUB_APP_CLIENT_ID !== "fixture-client" ||
  process.env.GITHUB_PUBLISH_CLIENT_ID !== "fixture-publisher" ||
  !/^http:\/\/localhost:\d+\/api\/github\/callback$/.test(
    process.env.GITHUB_APP_CALLBACK_URL,
  ) ||
  !process.env.NEON_AUTH_BASE_URL?.startsWith("http://127.0.0.1:")
)
  throw new Error("The GitHub fixture requires the isolated Playwright app.");

const original = globalThis.fetch;
const reader = "ghu_fixture_reader";
const otherReader = "ghu_other_reader";
const writer = "ghu_fixture_writer";
const path = "guide.md";
const reject = () =>
  Response.json({ error: "Unsupported fixture request" }, { status: 403 });
let head = "a".repeat(40);
let blob = "b".repeat(40);
let content = "# Original";
const tree = "c".repeat(40);
const syncTree = "9".repeat(40);
const reviewTree = "ae".repeat(20);
function syncFile(path, text) {
  const sha = createHash("sha1")
    .update("blob " + Buffer.byteLength(text) + "\0")
    .update(text)
    .digest("hex");
  return { path, text, sha };
}
const initialSyncFiles = () => [
  syncFile("intro.md", "# Starting point\n\n- Tea in Uji\n"),
  syncFile("setup.md", "# Setup"),
];
let synced = initialSyncFiles();
// Keep every revision addressable by SHA, including the last shared version
// after a separate contributor changes the branch.
const initialReview = () => syncFile("plan.md", "Meet in Kyoto on Sunday.");
let review = initialReview();
let reviewHistory = [review];
const directTree = "0".repeat(40);
const initialDirectFile = () => syncFile("solo.md", "# Personal note");
let directFile = initialDirectFile();
const docsTree = "4".repeat(40);
const docs = ["intro.md", "setup.markdown", "attachment.txt"].map(
  (name, i) => ({
    path: name,
    sha: String(i + 5).repeat(40),
    text: "# Guide " + (i + 1),
  }),
);
const folder = "1".repeat(40);
const createdBlob = "2".repeat(40);
let createdContent;
const destination = "notes/summary.md";

globalThis.fetch = async function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!["github.com", "api.github.com"].includes(url.hostname))
    return original(input, options);

  const request = new Request(input, options);
  if (
    url.href === "https://github.com/login/oauth/access_token" &&
    request.method === "POST"
  ) {
    const body = new URLSearchParams(await request.text());
    const publisher = body.get("client_id") === "fixture-publisher";
    const code = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    // Separate user grants can list different repositories in the same org.
    const other = !publisher && body.get("code") === "other-" + code;
    if (
      (!publisher && body.get("client_id") !== "fixture-client") ||
      body.get("client_secret") !==
        (publisher ? "fixture-publisher-secret" : "fixture-secret") ||
      (!other && body.get("code") !== code) ||
      body.get("redirect_uri") !== process.env.GITHUB_APP_CALLBACK_URL
    )
      return reject();
    // Separate browser projects share one Next server during --browser=all.
    if (!publisher) {
      synced = initialSyncFiles();
      review = initialReview();
      reviewHistory = [review];
      directFile = initialDirectFile();
    }
    return Response.json({
      access_token: publisher ? writer : other ? otherReader : reader,
      token_type: "bearer",
      expires_in: 1800,
      refresh_token: "ghr_fixture",
      refresh_token_expires_in: 15897600,
    });
  }
  if (url.origin !== "https://api.github.com") return reject();
  const bearer = request.headers.get("authorization");
  const other = bearer === "Bearer " + otherReader;
  const repo = other ? "fixtures/reference" : "fixtures/handbook";
  if (!other && bearer !== "Bearer " + reader && bearer !== "Bearer " + writer)
    return reject();
  if (request.method === "GET") {
    switch (url.pathname) {
      case "/user/installations":
        return Response.json({
          total_count: 1,
          installations: [
            {
              id: 7,
              account: { login: "fixtures" },
              permissions: {
                contents: bearer === "Bearer " + writer ? "write" : "read",
              },
            },
          ],
        });
      case "/user/installations/7/repositories":
        return Response.json({
          total_count: 1,
          repositories: [
            {
              id: other ? 302 : 301,
              full_name: repo,
              default_branch: "main",
              permissions: { push: bearer === "Bearer " + writer },
            },
          ],
        });
      case "/repos/" + repo + "/branches/main":
        return Response.json({
          name: "main",
          commit: { sha: head, commit: { tree: { sha: tree } } },
        });
      case "/repos/" + repo + "/git/trees/" + tree:
        return Response.json({
          sha: tree,
          truncated: false,
          tree: [
            { type: "tree", path: "direct", mode: "040000", sha: directTree },
            { type: "tree", path: "review", mode: "040000", sha: reviewTree },
            { type: "tree", path: "mirror", mode: "040000", sha: syncTree },
            { type: "tree", path: "docs", mode: "040000", sha: docsTree },
            ...(createdContent
              ? [{ type: "tree", path: "notes", mode: "040000", sha: folder }]
              : []),
            {
              type: "blob",
              path,
              mode: "100644",
              sha: blob,
              size: Buffer.byteLength(content),
            },
          ],
        });
      case "/repos/" + repo + "/git/trees/" + directTree:
        return Response.json({
          sha: directTree,
          truncated: false,
          tree: [
            {
              path: directFile.path,
              sha: directFile.sha,
              type: "blob",
              mode: "100644",
              size: Buffer.byteLength(directFile.text),
            },
          ],
        });
      case "/repos/" + repo + "/git/trees/" + reviewTree:
      case "/repos/" + repo + "/git/trees/" + syncTree:
        return Response.json({
          sha: url.pathname.endsWith(reviewTree) ? reviewTree : syncTree,
          truncated: false,
          tree: (url.pathname.endsWith(reviewTree) ? [review] : synced).map(
            ({ path, sha, text }) => ({
              path,
              sha,
              type: "blob",
              mode: "100644",
              size: Buffer.byteLength(text),
            }),
          ),
        });
      case "/repos/" + repo + "/git/trees/" + docsTree:
        return Response.json({
          sha: docsTree,
          truncated: false,
          tree: docs.map(({ path, sha, text }) => ({
            path,
            sha,
            type: "blob",
            mode: "100644",
            size: Buffer.byteLength(text),
          })),
        });
      case "/repos/" + repo + "/git/trees/" + folder:
        if (!createdContent) return reject();
        return Response.json({
          sha: folder,
          truncated: false,
          tree: [
            {
              type: "blob",
              path: "summary.md",
              mode: "100644",
              sha: createdBlob,
              size: Buffer.byteLength(createdContent),
            },
          ],
        });
      case "/repos/" + repo + "/git/blobs/" + createdBlob:
        if (!createdContent) return reject();
        return Response.json({
          sha: createdBlob,
          size: Buffer.byteLength(createdContent),
          encoding: "base64",
          content: Buffer.from(createdContent).toString("base64"),
        });
      case "/repos/" + repo + "/git/blobs/" + blob:
        return Response.json({
          sha: blob,
          size: Buffer.byteLength(content),
          encoding: "base64",
          content: Buffer.from(content).toString("base64"),
        });
    }
    const doc = [...docs, ...synced, ...reviewHistory, directFile].find(
      (entry) => url.pathname === "/repos/" + repo + "/git/blobs/" + entry.sha,
    );
    if (doc)
      return Response.json({
        sha: doc.sha,
        size: Buffer.byteLength(doc.text),
        encoding: "base64",
        content: Buffer.from(doc.text).toString("base64"),
      });
    return reject();
  }
  if (
    request.method !== "POST" ||
    url.pathname !== "/graphql" ||
    bearer !== "Bearer " + writer
  )
    return reject();
  const { query, variables } = await request.json();
  if (
    query.trim().startsWith("query PublishingBranch") &&
    variables.owner === "fixtures" &&
    variables.name === "handbook" &&
    variables.ref === "refs/heads/main"
  )
    return Response.json({
      data: {
        repository: {
          databaseId: 301,
          ref: { id: "branch", target: { oid: head } },
        },
      },
    });
  const inputData = variables.input;
  const changes = inputData?.fileChanges;
  const addition = changes?.additions?.[0];
  if (addition?.path === "review/plan.md") {
    const sync = query.trim().startsWith("mutation SyncMarkdown");
    if (
      (!sync &&
        (!query.trim().startsWith("mutation PublishMarkdown") ||
          variables.path !== addition.path)) ||
      inputData.branch.id !== "branch" ||
      inputData.expectedHeadOid !== head ||
      changes.deletions ||
      changes.additions.length !== 1
    )
      return reject();
    review = syncFile(
      review.path,
      Buffer.from(addition.contents, "base64").toString(),
    );
    reviewHistory.push(review);
    head = createHash("sha1")
      .update(head + review.sha)
      .digest("hex");
    return Response.json({
      data: {
        createCommitOnBranch: {
          commit: { oid: head, file: { oid: review.sha } },
        },
      },
    });
  }
  if (query.trim().startsWith("mutation SyncMarkdown")) {
    if (
      inputData.branch.id !== "branch" ||
      inputData.expectedHeadOid !== head ||
      changes.deletions ||
      changes.additions.length !== 1 ||
      addition.path !== "mirror/intro.md"
    )
      return reject();
    const next = Buffer.from(addition.contents, "base64").toString();
    if (next.trimEnd() !== "# Sent from Editora") return reject();
    synced[0] = syncFile("intro.md", next);
    head = "8".repeat(40);
    const committed = head;
    // Only a successful, head-pinned Editora write triggers an independent
    // follow-up commit from a GitHub contributor in this fixture.
    synced[1] = syncFile(
      "setup.md",
      "# Changed on GitHub\n\n| Stop |\n| --- |\n| Kyoto |\n",
    );
    synced.push(syncFile("added.md", "# Added on GitHub"));
    head = "f".repeat(40);
    return Response.json({
      data: { createCommitOnBranch: { commit: { oid: committed } } },
    });
  }
  if (
    !query.trim().startsWith("mutation PublishMarkdown") ||
    variables.path !== addition?.path ||
    inputData.branch.id !== "branch" ||
    inputData.expectedHeadOid !== head ||
    changes.deletions ||
    changes.additions.length !== 1
  )
    return reject();
  if (addition.path === "direct/solo.md") {
    const draft = Buffer.from(addition.contents, "base64").toString();
    directFile = syncFile("solo.md", draft);
    head = createHash("sha1")
      .update(head + directFile.sha)
      .digest("hex");
    return Response.json({
      data: {
        createCommitOnBranch: {
          commit: { oid: head, file: { oid: directFile.sha } },
        },
      },
    });
  }
  if (addition.path === destination && !createdContent) {
    const draft = Buffer.from(addition.contents, "base64").toString();
    if (
      draft.trimEnd() !== "My new note" ||
      inputData.message.headline !== "Create Markdown from Editora"
    )
      return reject();
    head = "3".repeat(40);
    createdContent = draft;
    return Response.json({
      data: {
        createCommitOnBranch: {
          commit: { oid: head, file: { oid: createdBlob } },
        },
      },
    });
  }
  if (
    addition.path !== path ||
    Buffer.from(addition.contents, "base64").toString().trimEnd() !==
      "# Reviewed"
  )
    return reject();
  content = Buffer.from(addition.contents, "base64").toString();
  head = "d".repeat(40);
  blob = "e".repeat(40);
  return Response.json({
    data: {
      createCommitOnBranch: { commit: { oid: head, file: { oid: blob } } },
    },
  });
};
