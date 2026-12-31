import type { Page } from "@playwright/test";
import postgres from "postgres";
import { documentText, expect, signUp, test } from "./fixtures";
import { invite, join } from "./room-fixture";

test("owners can start repository authorization without exposing a secret or sending a workspace ID to GitHub", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Requires the local GitHub App configuration",
  );
  await signUp(page, "Repository Owner");
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await expect(
    page.getByText(/autosaves only to this workspace/),
  ).toContainText("approve a commit to the selected branch");
  await expect(
    page.getByText(/including people without repository access/),
  ).toBeVisible();
  for (const app of ["reader", "publisher"]) {
    const install = page.getByRole("link", {
      name: "Install " + app,
      exact: true,
    });
    await expect(install).toBeVisible();
    await expect(install).toHaveAttribute(
      "href",
      "https://github.com/apps/fixture-" + app + "/installations/new",
    );
  }
  const workspace = new URL(page.url()).searchParams.get("workspaceId");
  expect(workspace).toBeTruthy();
  let authorization = "";
  await page.route("**/api/github/connect", async (route) => {
    const start = await route.fetch({ maxRedirects: 0 });
    expect(start.status()).toBe(303);
    authorization = start.headers().location;
    await route.fulfill({
      status: 200,
      contentType: "text/plain",
      body: "Provider fixture",
    });
  });
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(page.getByText("Provider fixture")).toBeVisible();
  const dest = new URL(authorization);
  expect(dest.origin + dest.pathname).toBe(
    "https://github.com/login/oauth/authorize",
  );
  expect(dest.searchParams.get("client_id")).toEqual("fixture-client");
  expect(dest.searchParams.get("code_challenge_method")).toBe("S256");
  expect(dest.href).not.toContain(workspace);
  expect(dest.href).not.toContain("fixture-secret");
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "github_oauth_state",
  );
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.value).not.toContain(dest.searchParams.get("state"));
  await page.goto("/api/github/callback?state=wrong&code=unused");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "authorization failed",
  );
  expect(page.url()).not.toContain("unused");
});

test("anonymous document links retain their local destination through sign-in", async ({
  page,
}) => {
  const path = "/app/doc/" + crypto.randomUUID();
  await page.goto(path);
  await expect(page).toHaveURL(/\/sign-in\?/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(path);
});

async function githubFixture(
  page: Page,
  account: "primary" | "other" = "primary",
) {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Requires the local GitHub transport",
  );
  const clients: string[] = [];
  await page.route("https://github.com/**", (route) => route.abort());
  await page.route("**/api/github/connect", async (route) => {
    // The app returns its own real OAuth redirect and state cookie. Replace
    // only the destination so the synthetic exchange stays on loopback.
    const start = await route.fetch({ maxRedirects: 0 });
    expect(start.status()).toBe(303);
    const auth = new URL(start.headers().location);
    expect(auth.origin + auth.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    clients.push(auth.searchParams.get("client_id")!);
    const callback = new URL(auth.searchParams.get("redirect_uri")!);
    expect(callback.origin).toBe(new URL(page.url()).origin);
    callback.searchParams.set("state", auth.searchParams.get("state")!);
    const prefix = account === "other" ? "other-" : "";
    callback.searchParams.set(
      "code",
      prefix + auth.searchParams.get("code_challenge")!,
    );
    await route.fulfill({
      response: start,
      headers: { ...start.headers(), location: callback.href },
    });
  });

  return clients;
}

test("public GitHub access keeps independent workspace owners and repository grants isolated", async ({
  page,
  browser,
}) => {
  await githubFixture(page);
  const other = await browser.newPage();
  try {
    await githubFixture(other, "other");
    async function connect(owner: Page, name: string) {
      await signUp(owner, name);
      await owner.getByRole("link", { name: "Import from GitHub" }).click();
      await owner.getByRole("button", { name: "Connect GitHub" }).click();
      await owner
        .getByRole("button", { name: "Connect folder", exact: true })
        .click();
      await owner.getByLabel("Collection name").fill(name);
      await owner.getByLabel("Directory path").fill("docs");
      return new URL(owner.url()).searchParams.get("workspaceId")!;
    }
    const primaryId = await connect(page, "Handbook owner");
    const otherId = await connect(other, "Reference owner");
    expect(primaryId).toBeTruthy();
    expect(otherId).toBeTruthy();
    expect(primaryId).not.toBe(otherId);
    async function browse(owner: Page, repository: string) {
      await owner.getByLabel("GitHub repository").fill(repository);
      await owner.getByRole("button", { name: "Connect and browse" }).click();
    }
    await browse(page, "fixtures/handbook");
    await expect(
      page.getByRole("checkbox", { name: "Allow automatic two-way sync" }),
    ).toBeVisible();
    const folderId = await page
      .getByLabel("Connected folder", { exact: true })
      .inputValue();
    // A valid second session cannot consent on behalf of the first workspace.
    const denied = await other.request.post("/api/github/connect", {
      headers: { origin: new URL(other.url()).origin },
      form: {
        workspaceId: primaryId,
        folderId,
        purpose: "sync",
        approveSync: "yes",
      },
      maxRedirects: 0,
    });
    expect(denied.status()).toBe(403);
    const deniedFile = await other.request.post("/app/github/direct/file", {
      headers: { origin: new URL(other.url()).origin },
      data: {
        action: "read",
        workspaceId: primaryId,
        repository: "fixtures/handbook",
        branch: "main",
        path: "direct/solo.md",
      },
    });
    expect(deniedFile.status()).toBe(403);
    expect(deniedFile.headers()["cache-control"]).toContain("no-store");
    await browse(other, "fixtures/handbook");
    await expect(
      other.getByText(/GitHub App is installed and can read this repository/),
    ).toBeVisible();
    await expect(
      other.getByLabel("Connected folder", { exact: true }),
    ).toHaveCount(0);
    await expect(
      other.getByRole("button", { name: "Authorize automatic sync" }),
    ).toHaveCount(0);
    await browse(other, "fixtures/reference");
    await expect(
      other.getByRole("checkbox", { name: "Allow automatic two-way sync" }),
    ).toBeVisible();
    await other.reload();
    const options = other
      .getByLabel("Connected folder", { exact: true })
      .locator("option");
    await expect(options).toHaveCount(1);
    await expect(options).toContainText("fixtures/reference");
    await page.reload();
    await expect(
      page.getByLabel("Connected folder", { exact: true }).locator("option"),
    ).toHaveText([/fixtures\/handbook/]);
  } finally {
    await other.close();
  }
});

test("a linked draft requires a separate publisher, current diff and explicit approval", async ({
  page,
}) => {
  const clients = await githubFixture(page);
  await signUp(page, "Github Owner");
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "GitHub", exact: true }).click();
  const connect = page.getByRole("button", { name: "Connect GitHub" });
  await connect.click();
  const publisher = page.getByRole("button", { name: "Connect publisher" });
  await expect(publisher).toBeVisible();
  const github = page.url();
  const compare = async () => {
    const repository = page.getByLabel("Repository", { exact: true });
    const path = page.getByLabel("Markdown file", { exact: true });
    await expect(async () => {
      await repository.fill("fixtures/handbook");
      await path.fill("guide.md");
      expect(await repository.inputValue()).toBe("fixtures/handbook");
      expect(await path.inputValue()).toBe("guide.md");
    }).toPass({ timeout: 5000 });
    await page.getByRole("button", { name: "Import or compare" }).click();
  };
  await compare();
  await expect(page).toHaveURL(/\/app\/doc\//, { timeout: 15000 });
  const doc = page.url();
  const edit = async (text: string) => {
    await expect(page.locator(".tiptap-prose")).toBeEditable({
      timeout: 30000,
    });
    await page.getByRole("button", { name: "Markdown source" }).click();
    await page.getByLabel("Document markdown source").fill(text);
    await expect(page.getByText(/Saved \d/)).toBeVisible();
  };
  await expect(page.locator(".tiptap-prose h1")).toHaveText("Original");
  const source = page.getByRole("link", {
    name: "Open on GitHub",
    exact: true,
  });
  await expect(source).toHaveAttribute(
    "href",
    "https://github.com/fixtures/handbook/blob/main/guide.md",
  );
  await expect(source).toHaveAttribute("target", "_blank");
  await expect(source).toHaveAttribute("rel", "noopener noreferrer");
  await expect(source).toHaveAttribute("data-command", "openGithubFile");
  await edit("# Draft");
  await page.goto(github);
  await compare();
  await expect(page.getByText("+ # Draft", { exact: true })).toBeVisible();
  const commit = page.getByRole("button", { name: "Commit to GitHub" });
  await expect(commit).toHaveCount(0);
  await publisher.click();
  await expect(page.getByText(/Publisher connected/)).toBeVisible();
  expect(clients).toEqual(["fixture-client", "fixture-publisher"]);
  await compare();
  await expect(commit).toBeVisible();
  const approve = page.getByRole("checkbox", {
    name: /I reviewed the saved Markdown/,
  });
  await commit.click();
  expect(await approve.evaluate((element) => element.matches(":invalid"))).toBe(
    true,
  );
  const other = await page.context().newPage();
  await other.goto(doc);
  await expect(other.locator(".tiptap-prose h1")).toHaveText("Draft");
  await other.getByRole("button", { name: "Markdown source" }).click();
  await other.getByLabel("Document markdown source").fill("# Reviewed");
  await expect(other.getByText(/Saved \d/)).toBeVisible();
  await other.close();
  await approve.check();
  await commit.click();
  await expect(
    page.getByText(/The saved draft, branch or access changed/),
  ).toBeVisible();
  await compare();
  await expect(page.getByText("+ # Reviewed", { exact: true })).toBeVisible();
  await approve.check();
  await commit.click();
  await expect(page.getByText(/Committed to GitHub/)).toBeVisible();
  await compare();
  await expect(page.getByText("The saved draft matches GitHub.")).toBeVisible();
  await expect(commit).toHaveCount(0);
  await page.getByRole("button", { name: "End GitHub session" }).click();
  await page.waitForURL(/\/app$/);
  await page.goto(github);
  await expect(connect).toBeVisible();
  expect(
    (await page.context().cookies()).filter((cookie) =>
      cookie.name.startsWith("github_"),
    ),
  ).toEqual([]);
});

test("publish a saved note in a new folder and compare the resulting link", async ({
  page,
}) => {
  await githubFixture(page);
  await signUp(page, "Note Owner");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const doc = page.url();
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable({ timeout: 30000 });
  await editor.fill("My new note");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "GitHub", exact: true }).click();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("button", { name: "Connect publisher" }).click();
  // The reader page already has a Connect folder button. Wait for the
  // publisher callback before interacting with the replacement page.
  await expect(page.getByText(/Publisher connected\./)).toBeVisible();
  await page
    .getByRole("button", { name: "Connect folder", exact: true })
    .click();
  await page.getByLabel("Collection name").fill("Existing documents");
  await page.getByLabel("GitHub repository").fill("fixtures/handbook");
  await page.getByLabel("Directory path").fill("docs");
  await page.getByRole("button", { name: "Connect and browse" }).click();
  await page.getByRole("button", { name: "Publish to folder" }).click();
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(
    "fixtures/handbook",
  );
  await expect(page.getByLabel("Branch", { exact: true })).toHaveValue("main");
  await expect(page.getByLabel("Markdown file", { exact: true })).toHaveValue(
    "docs/",
  );
  await page.getByLabel("Workspace note").selectOption(doc.split("/").at(-1)!);
  const path = page.getByLabel("Markdown file", { exact: true });
  await page
    .getByLabel("Repository", { exact: true })
    .fill("fixtures/handbook");
  await path.fill("guide.md");
  const preview = page.getByRole("button", { name: "Preview new file" });
  await preview.click();
  await expect(page.getByText(/already exists on GitHub/)).toBeVisible();
  const commit = page.getByRole("button", { name: "Commit to GitHub" });
  await expect(commit).toHaveCount(0);
  await path.fill("notes/summary.md");
  await preview.click();
  await expect(page.locator("pre")).toHaveText("My new note");
  await path.fill("notes/other.md");
  await expect(commit).toHaveCount(0);
  await path.fill("notes/summary.md");
  await preview.click();
  await page
    .getByRole("checkbox", { name: /I reviewed the saved Markdown/ })
    .check();
  await commit.click();
  await expect(page.getByText(/Committed to GitHub/)).toBeVisible();
  await page.getByRole("button", { name: "Import existing" }).click();
  await page
    .getByLabel("Repository", { exact: true })
    .fill("fixtures/handbook");
  await path.fill("notes/summary.md");
  await page.getByRole("button", { name: "Import or compare" }).click();
  await expect(page.getByText("The saved draft matches GitHub.")).toBeVisible();
  await expect(
    page.getByRole("main").locator('a[href="' + new URL(doc).pathname + '"]'),
  ).toHaveCount(1);
});

test("a GitHub collection imports two files, reopens from the sidebar and keeps edits after disconnect", async ({
  page,
}) => {
  await githubFixture(page);
  await signUp(page, "Folder Owner");
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page
    .getByRole("button", { name: "Connect folder", exact: true })
    .click();
  await page.getByLabel("Collection name").fill("Handbook");
  await page.getByLabel("GitHub repository").fill("fixtures/handbook");
  await page.getByLabel("Directory path").fill("docs");
  await page.getByRole("button", { name: "Connect and browse" }).click();
  await page.getByRole("checkbox", { name: "docs/intro.md" }).check();
  await page.getByRole("checkbox", { name: "docs/setup.markdown" }).check();
  await expect(page.getByText(/attachment.txt|guide\.md/)).toHaveCount(0);
  await page.getByRole("button", { name: "Add selected notes" }).click();
  const intro = page.getByRole("link", { name: "docs/intro.md" });
  const setup = page.getByRole("link", { name: "docs/setup.markdown" });
  await expect(setup).toBeVisible();
  const setupHref = await setup.getAttribute("href");
  await intro.click();
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toHaveText("Guide 1");
  await expect(editor).toBeEditable();
  const introUrl = page.url();
  await editor.fill("Keep this local draft");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.getByRole("button", { name: "Actions for Handbook" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Delete collection" }),
  ).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Browse GitHub" }).click();
  await page.getByRole("button", { name: "Browse files" }).click();
  await expect(setup).toHaveAttribute("href", setupHref!);
  await expect(intro).toHaveAttribute("href", new URL(introUrl).pathname);
  await page.getByRole("button", { name: "Compare docs/intro.md" }).click();
  await expect(page.getByLabel("Markdown file", { exact: true })).toHaveValue(
    "docs/intro.md",
  );
  await page.getByRole("button", { name: "Import or compare" }).click();
  await expect(
    page.getByText("+ # Keep this local draft", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Disconnect folder", exact: true })
    .click();
  await page.getByRole("button", { name: "Confirm disconnect" }).click();
  await expect(page.getByText(/Folder disconnected/)).toBeVisible();
  await page.goto(introUrl);
  await expect(editor).toHaveText("Keep this local draft");
  await page.goto(setupHref!);
  await expect(editor).toHaveText("Guide 2");
});

test("automatic sync imports a folder, commits edits and pulls external changes after browser authorization ends", async ({
  page,
  request,
}) => {
  const clients = await githubFixture(page);
  await signUp(page, "Sync Owner");
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page
    .getByRole("button", { name: "Connect folder", exact: true })
    .click();
  await page.getByLabel("Collection name").fill("Mirrored notes");
  await page.getByLabel("GitHub repository").fill("fixtures/handbook");
  await page.getByLabel("Directory path").fill("mirror");
  await page.getByRole("button", { name: "Connect and browse" }).click();
  const approve = page.getByRole("checkbox", {
    name: "Allow automatic two-way sync",
  });
  const authorize = page.getByRole("button", {
    name: "Authorize automatic sync",
  });
  await authorize.click();
  await expect(approve).not.toBeChecked();
  expect(clients).toEqual(["fixture-client"]);
  await approve.check();
  await authorize.click();
  const stop = page.getByRole("button", { name: "Stop sync" });
  await expect(stop).toBeVisible();
  expect(clients).toEqual(["fixture-client", "fixture-publisher"]);
  await expect(
    page.getByRole("button", { name: "Add selected notes" }),
  ).toHaveCount(0);
  const github = page.url();
  await page.getByRole("button", { name: "End GitHub session" }).click();
  await page.waitForURL(/\/app$/);
  await page.goto(github);
  await expect(stop).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect GitHub" }),
  ).toBeVisible();

  const tick = async () => {
    const result = await request.post("/api/collab/github-sync", {
      headers: { "x-collab-secret": process.env.EDITORIAL_TEST_ROOM_SECRET! },
    });
    expect(result.ok()).toBe(true);
    await page.reload();
  };
  const intro = page.getByRole("link", { name: "mirror/intro.md" });
  const setup = page.getByRole("link", { name: "mirror/setup.md" });
  await expect(async () => {
    await tick();
    await expect(intro).toBeVisible({ timeout: 1000 });
    await expect(setup).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20000 });
  const setupHref = await setup.getAttribute("href");
  await intro.click();
  await expect(
    page.getByText("GitHub auto-sync enabled", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".tiptap-prose h1")).toHaveText("Starting point");
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable();
  // Merely focusing the imported list must not append an empty paragraph,
  // which would turn its final newline into a change and trigger a commit.
  await editor.locator("li").click();
  await expect(editor.locator(":scope > :last-child")).toHaveJSProperty(
    "tagName",
    "UL",
  );
  const list = await editor.locator("ul").boundingBox();
  if (!list) throw Error("Missing imported list");
  await page.mouse.click(list.x + 10, list.y + list.height + 40);
  await editor.press("Enter");
  await editor.press("Enter");
  await page.keyboard.insertText("After the list");
  await expect(editor.locator("li")).toHaveText("Tea in Uji");
  await expect(editor.locator(":scope > p").first()).toHaveText(
    "After the list",
  );
  await page.getByRole("button", { name: "Markdown source" }).click();
  await page.getByLabel("Document markdown source").fill("# Sent from Editora");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.goto(github);
  // The fixture adds a new file and changes setup.md only after it receives
  // the expected branch, path and contents in an automatic commit.
  await expect(async () => {
    await tick();
    await expect(
      page.getByRole("link", { name: "mirror/added.md" }),
    ).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 35000, intervals: [1500, 3000] });
  await expect(setup).toHaveAttribute("href", setupHref!);
  await setup.click();
  await expect(page.locator(".tiptap-prose h1")).toHaveText(
    "Changed on GitHub",
  );
  await expect(editor).toBeEditable();
  await editor.locator("pre[data-markdown-block]").click();
  await expect(editor.locator(":scope > p")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(editor.locator("pre[data-markdown-block] + p")).toBeVisible();
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.goto(github);
  await stop.click();
  await expect(stop).toHaveCount(0);
  await page.reload();
  await expect(stop).toHaveCount(0);
});

test("GitHub only saves without a hosted copy and preserves conflicting drafts in their original tab", async ({
  page,
}) => {
  await githubFixture(page);
  const database = process.env.TEST_DATABASE_URL;
  if (
    !database ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(database).hostname)
  ) {
    throw new Error("GitHub-only check requires local PostgreSQL");
  }
  await signUp(page, "Personal editor");
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  await page.getByRole("link", { name: "GitHub only", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/github\/direct\?/);
  const workspaceId = new URL(page.url()).searchParams.get("workspaceId")!;
  expect(workspaceId).toBeTruthy();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("button", { name: "Connect publisher" }).click();
  await expect(
    page.getByRole("heading", { name: "GitHub only" }),
  ).toBeVisible();
  const route = "/app/github/direct/file";
  const openFile = async (tab: Page) => {
    await tab
      .getByLabel("Repository", { exact: true })
      .fill("fixtures/handbook");
    await tab.getByLabel("Folder", { exact: true }).fill("direct");
    await tab.getByRole("button", { name: "Browse files" }).click();
    await tab.getByRole("button", { name: "direct/solo.md" }).click();
    return tab.getByLabel("Markdown", { exact: true });
  };
  const source = await openFile(page);
  await expect(source).toHaveValue("# Personal note");
  const save = page.getByRole("button", { name: "Save to GitHub" });
  const autosave = page.getByRole("checkbox", { name: "Autosave to GitHub" });
  await expect(autosave).not.toBeChecked();
  const saved = (tab: Page) =>
    tab.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === route &&
        response.request().postDataJSON()?.action === "save",
    );

  // A different tab must see GitHub's copy, even with the same account.
  const other = await page.context().newPage();
  try {
    const localDraft = "# Unpublished changes";
    await source.fill(localDraft);
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    await expect(await openFile(page)).toHaveValue(localDraft);
    await other.goto(page.url());
    const peer = await openFile(other);
    await expect(peer).toHaveValue("# Personal note");
    const exact = "---\ntitle: My note\n---\n\nPreserve  \nline break 🪴\n";
    const firstSave = saved(other);
    await other.getByRole("checkbox", { name: "Autosave to GitHub" }).check();
    await peer.fill(exact);
    const result = await firstSave;
    expect(result.status()).toBe(200);
    expect(result.headers()["cache-control"]).toContain("no-store");
    const conflict = saved(page);
    await save.click();
    expect((await conflict).status()).toBe(409);
    await expect(page.getByText(/File changed on GitHub/)).toBeVisible();
    await expect(source).toHaveValue(localDraft);
    await page.getByRole("button", { name: "Discard draft" }).click();
    await page.getByRole("button", { name: "Discard and reload" }).click();
    await expect(source).toHaveValue(exact);
    const manual = saved(page);
    await source.fill("# Saved by hand");
    await save.click();
    expect((await manual).status()).toBe(200);
    await other.getByRole("button", { name: "Refresh from GitHub" }).click();
    await expect(peer).toHaveValue("# Saved by hand");
  } finally {
    await other.close();
  }

  // Check the underlying tables, including rows that would be encrypted
  // and therefore impossible to detect with a plaintext search.
  const sql = postgres(database, { max: 1, prepare: false });
  try {
    const [rows] = await sql`
      select
        (select count(*)::int from document where workspace_id = ${workspaceId}) as documents,
        (select count(*)::int from folder where workspace_id = ${workspaceId}) as folders
    `;
    expect(rows).toEqual({ documents: 0, folders: 0 });
  } finally {
    await sql.end();
  }
});

test("folder sync merges independent edits and resolves overlapping edits in an open room", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  await githubFixture(page);
  await signUp(page, "Review owner");
  await page.getByRole("link", { name: "Import from GitHub" }).click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Connect GitHub").click();
  await button("Connect publisher").click();
  await expect(page.getByText(/Publisher connected\./)).toBeVisible();
  await button("Connect folder").click();
  await page.getByLabel("Collection name").fill("Travel");
  await page.getByLabel("GitHub repository").fill("fixtures/handbook");
  await page.getByLabel("Directory path").fill("review");
  await button("Connect and browse").click();
  await page
    .getByRole("checkbox", { name: "Allow automatic two-way sync" })
    .check();
  await button("Authorize automatic sync").click();
  await expect(button("Stop sync")).toBeVisible();

  const github = new URL(page.url());
  const path = "review/plan.md";
  const link = page.getByRole("link", { name: path, exact: true });
  const tick = async () => {
    const response = await request.post("/api/collab/github-sync", {
      headers: { "x-collab-secret": process.env.EDITORIAL_TEST_ROOM_SECRET! },
    });
    expect(response.ok()).toBe(true);
  };
  // The GitHub-only transport acts like a second contributor pushing directly
  // to the repository. It never writes the workspace note or its sync state.
  async function direct(
    action: "read" | "save",
    sha?: string,
    markdown?: string,
  ) {
    const response = await page.request.post("/app/github/direct/file", {
      headers: { Origin: github.origin },
      data: {
        action,
        sha,
        markdown,
        path,
        repository: "fixtures/handbook",
        workspaceId: github.searchParams.get("workspaceId"),
        branch: "main",
      },
    });
    expect(response.status()).toBe(200);
    return response.json();
  }
  async function push(markdown: string) {
    const { sha } = await direct("read");
    await direct("save", sha, markdown);
  }
  async function expectPublished(text: string) {
    await expect(async () => {
      await tick();
      expect((await direct("read")).markdown.trimEnd()).toBe(text);
    }).toPass({ intervals: [500, 1500, 3000], timeout: 25000 });
  }
  await expect(async () => {
    await tick();
    await page.reload();
    await expect(link).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20000 });

  const room = await page.context().newPage();
  const peer = await browser.newPage();
  try {
    await room.goto((await link.getAttribute("href"))!);
    const editor = room.locator(".tiptap-prose");
    await expect(editor).toHaveText("Meet in Kyoto on Sunday.");
    await expect(editor).toBeEditable();
    const invitation = await invite(room);
    await signUp(peer, "Second writer");
    await join(peer, invitation);
    await peer.goto(room.url());
    const peerEditor = peer.locator(".tiptap-prose");
    await expect(peerEditor).toBeEditable();
    const expectBoth = async (text: string) => {
      for (const target of [editor, peerEditor])
        await expect.poll(() => documentText(target)).toBe(text);
    };
    await expectBoth("Meet in Kyoto on Sunday.");
    const edit = async (text: string) => {
      await editor.fill(text);
      await expect(room.getByText(/Saved \d/)).toBeVisible();
    };

    await edit("Meet in Osaka on Sunday.");
    await push("Meet in Kyoto on Monday.");
    await expectPublished("Meet in Osaka on Monday.");
    await expectBoth("Meet in Osaka on Monday.");

    await edit("Meet in Tokyo on Monday.");
    await push("Meet in Kobe on Monday.");
    await expect(async () => {
      await tick();
      await page.reload();
      await expect(button("Review conflict")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20000 });
    await expectBoth("Meet in Tokyo on Monday.");
    expect((await direct("read")).markdown).toBe("Meet in Kobe on Monday.");
    await button("Review conflict").click();
    const draft = page.getByLabel("Resolved Markdown", { exact: true });
    await expect(draft).toHaveValue(/Meet in Tokyo on Monday\./);
    await button("Use GitHub").click();
    await expect(draft).toHaveValue("Meet in Kobe on Monday.");
    await button("Use Editora").click();
    await expect(draft).toHaveValue(/Meet in Tokyo on Monday\./);
    // A newer push invalidates the review, even when the owner has already
    // edited their proposed resolution. Reload must preserve that draft.
    const proposal = "Meet in Tokyo on Monday. Then take the train to Kobe.";
    await draft.fill(proposal);
    await push("Meet in Nara on Monday.");
    await button("Apply resolution").click();
    const review = page.getByRole("region", { name: /Resolve conflict/ });
    await expect(review.getByRole("alert")).toBeVisible();
    await expectBoth("Meet in Tokyo on Monday.");
    expect((await direct("read")).markdown).toBe("Meet in Nara on Monday.");
    await button("Reload versions").click();
    await expect(
      page.getByRole("region", { name: "GitHub version" }),
    ).toContainText("Meet in Nara on Monday.");
    await expect(draft).toHaveValue(proposal);
    const merged = "Meet in Tokyo on Monday. Then take the train to Nara.";
    await draft.fill(merged);
    await button("Apply resolution").click();
    await expectBoth(merged);
    await expectPublished(merged);
    await page.reload();
    await expect(button("Review conflict")).toHaveCount(0);
    await expect(page.getByText(/Automatic sync · active/)).toBeVisible();

    const cited = merged.replace("Tokyo", "Tokyo[^3]");
    const upstream = merged.replace("Nara", "Nara[^3]");
    await edit(cited);
    await push(upstream);
    await expect(async () => {
      await tick();
      await page.reload();
      await expect(button("Review conflict")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20000 });
    await expectBoth(cited);
    expect((await direct("read")).markdown).toBe(upstream);
    await button("Review conflict").click();
    await expect(
      review.getByText(/Check \[\^3\] in both versions/),
    ).toBeVisible();
    await button("Cancel").click();
    await button("Stop sync").click();
    await expect(button("Stop sync")).toHaveCount(0);
  } finally {
    await peer.close();
    await room.close();
  }
});
