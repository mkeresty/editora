import type { Locator, Page } from "@playwright/test";
import { expect, signUp, test } from "./fixtures";

// Remote caret labels are view decorations. They can appear in the middle
// of a word in DOM textContent without being part of the shared document.
function documentText(editor: Locator) {
  return editor.evaluate((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    copy
      .querySelectorAll(".collaboration-carets__caret, .ProseMirror-yjs-cursor")
      .forEach((caret) => caret.remove());
    return Array.from(copy.children, (block) => block.textContent).join("\n");
  });
}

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
