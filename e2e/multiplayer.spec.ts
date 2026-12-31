import type { Locator, Page } from "@playwright/test";
import { documentText, expect, signUp, test } from "./fixtures";

async function placeAtEnd(editor: Locator) {
  await editor
    .locator("p")
    .last()
    .evaluate((paragraph) => {
      (paragraph.closest("[contenteditable]") as HTMLElement).focus();
      const selection = window.getSelection();
      selection?.selectAllChildren(paragraph);
      selection?.collapseToEnd();
    });
}

async function createDocument(page: Page) {
  await signUp(page, "Alice Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  await expect(page.locator(".tiptap-prose")).toBeEditable({ timeout: 30_000 });
  return page.url();
}

async function invite(page: Page, viewer = false) {
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "Invite people" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: /Invite to/ }),
  ).toBeVisible();
  if (viewer) await dialog.getByText("Can view", { exact: true }).click();
  const input = dialog.getByLabel("Invite link");
  await expect(input).toHaveValue(/\/join#[\w-]{22}$/);
  const link = await input.inputValue();
  await page.keyboard.press("Escape");
  return link;
}

async function join(page: Page, link: string) {
  await page.goto(link);
  await page.getByRole("button", { name: "Join workspace" }).click();
  await page.waitForURL(/\/app$/);
}

test("concurrent writers converge, reconnect and reopen a durable document", async ({
  page: a,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const probe = await request.post("/api/collab/ticket", {
    data: { documentId: "probe" },
  });
  expect(
    probe.status(),
    "The multiplayer release gate requires a configured service",
  ).toBe(401);
  const url = await createDocument(a);
  const editorA = a.locator(".tiptap-prose");
  await editorA.pressSequentially("# Shared notes");
  await editorA.press("Enter");
  const link = await invite(a);

  const b = await browser.newPage();
  const errors: string[] = [];
  b.on("pageerror", (e) => errors.push(e.message));
  await signUp(b, "Bob Writer");
  const documentId = url.split("/").at(-1);
  const denied = await b.request.post("/api/collab/ticket", {
    data: { documentId },
  });
  expect(denied.status()).toBe(404);
  await join(b, link);
  await b.goto(url);
  const editorB = b.locator(".tiptap-prose");
  await expect(editorB).toContainText("Shared notes", { timeout: 20_000 });
  await expect(a.getByTitle("Bob Writer", { exact: true })).toBeVisible();
  await expect(b.getByTitle("Alice Writer", { exact: true })).toBeVisible();

  // Insert one operation per writer at the same position, without waiting
  // for either peer's edit to reach the other.
  await Promise.all([
    editorA.locator("p").last().click(),
    editorB.locator("p").last().click(),
  ]);
  await Promise.all([
    a.keyboard.insertText("From Alice"),
    b.keyboard.insertText("From Bob"),
  ]);
  await expect.poll(() => documentText(editorA)).toContain("From Bob");
  await expect.poll(() => documentText(editorB)).toContain("From Alice");
  const shared = await documentText(editorA);
  await expect.poll(() => documentText(editorB)).toBe(shared);
  await expect(a.locator(".collaboration-carets__caret")).toBeVisible();

  await b.context().setOffline(true);
  await expect(
    b.getByRole("button", { name: "Retry connection" }),
  ).toBeVisible();
  await placeAtEnd(editorB);
  await b.keyboard.insertText("Offline draft");
  await expect(b.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await placeAtEnd(editorA);
  await a.keyboard.insertText("Still online");
  await a.getByLabel("Document title").fill("Shared offline guide");
  await a.getByLabel("Document title").blur();
  await expect(a.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await b.context().setOffline(false);
  await expect
    .poll(() => documentText(editorA), { timeout: 20_000 })
    .toContain("Offline draft");
  await expect
    .poll(() => documentText(editorB), { timeout: 20_000 })
    .toContain("Still online");
  const merged = await documentText(editorA);
  await expect.poll(() => documentText(editorB)).toBe(merged);
  await expect(b.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await expect(a.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await expect(b.getByLabel("Document title")).toHaveValue(
    "Shared offline guide",
  );
  await b.close();
  await a.goto("/app");
  await a.goto(url);
  await expect(editorA.locator("h1")).toHaveText("Shared notes");
  await expect.poll(() => documentText(editorA)).toBe(merged);
  for (const text of [
    "From Alice",
    "From Bob",
    "Offline draft",
    "Still online",
  ]) {
    await expect(editorA).toContainText(text);
  }
  expect(errors).toEqual([]);
});

test("a viewer follows edits without gaining workspace or document write controls", async ({
  page,
  browser,
}) => {
  const url = await createDocument(page);
  const link = await invite(page, true);
  const viewer = await browser.newPage();
  await signUp(viewer, "Vera Reader");
  await join(viewer, link);
  await viewer.goto(url);
  const content = viewer.locator(".tiptap-prose");
  await expect(viewer.getByText("View only", { exact: true })).toBeVisible();
  await expect(content).toHaveAttribute("contenteditable", "false");
  await expect(viewer.getByLabel("Document title")).not.toBeEditable();
  await expect(
    viewer.getByRole("button", {
      name: /New document|Write mode|Markdown source/,
    }),
  ).toHaveCount(0);
  await page.locator(".tiptap-prose").pressSequentially("Live for everyone");
  await expect(content).toContainText("Live for everyone");
  await viewer.getByRole("button", { name: "Switch workspace" }).click();
  await expect(
    viewer.getByRole("menuitem", { name: "Invite people" }),
  ).toHaveCount(0);
  await viewer.close();
});

test("three users converge, renew grants and revoke a live viewer", async ({
  page: a,
  browser,
}) => {
  test.setTimeout(195_000);
  const url = await createDocument(a);
  const edit = await invite(a);
  const view = await invite(a, true);
  const b = await browser.newPage();
  const c = await browser.newPage();
  const failures: string[] = [];
  for (const p of [b, c]) p.on("pageerror", (e) => failures.push(e.name));
  const editors = [a, b, c].map((p) => p.locator(".tiptap-prose"));
  try {
    await Promise.all([signUp(b, "Bob Editor"), signUp(c, "Vera Viewer")]);
    await Promise.all([join(b, edit), join(c, view)]);
    await Promise.all([b.goto(url), c.goto(url)]);
    for (const p of [a, b, c])
      for (const name of ["Alice Writer", "Bob Editor", "Vera Viewer"]) {
        await expect(p.getByTitle(new RegExp("^" + name))).toBeVisible();
      }
    await expect(editors[2]).toHaveAttribute("contenteditable", "false");
    await Promise.all(
      editors.slice(0, 2).map((e) => e.locator("p").last().click()),
    );
    await Promise.all([
      a.keyboard.insertText("Alice "),
      b.keyboard.insertText("Bob "),
    ]);
    for (const e of editors) {
      await expect.poll(() => documentText(e)).toContain("Alice");
      await expect.poll(() => documentText(e)).toContain("Bob");
    }
    await expect(a.getByText(/Saved \d/)).toBeVisible();
    const renewal = a.waitForResponse(
      (r) => r.url().endsWith("/api/collab/ticket") && r.status() === 200,
      { timeout: 130_000 },
    );
    await a.getByRole("button", { name: "Switch workspace" }).click();
    await a.getByRole("menuitem", { name: "Invite people" }).click();
    await a.getByRole("button", { name: "Access for Vera Viewer" }).click();
    await a.getByRole("menuitem", { name: "Remove access" }).click();
    await a
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove access" })
      .click();
    await expect(
      a.getByText("Workspace access removed.", { exact: true }),
    ).toBeVisible();
    await a.keyboard.press("Escape");
    await Promise.all([
      renewal,
      expect(c.getByText("Access unavailable", { exact: false })).toBeVisible({
        timeout: 130_000,
      }),
    ]);
    await expect(a.getByTitle("Vera Viewer", { exact: true })).toHaveCount(0);
    await placeAtEnd(editors[1]);
    await b.keyboard.insertText("After renewal");
    await expect
      .poll(() => documentText(editors[0]))
      .toContain("After renewal");
    await expect(b.getByText(/Saved \d/)).toBeVisible();
    expect(await documentText(editors[2])).not.toContain("After renewal");
    expect(failures).toEqual([]);
    await a.reload();
    await expect
      .poll(() => documentText(editors[0]))
      .toContain("After renewal");
  } finally {
    await b.close();
    await c.close();
  }
});
