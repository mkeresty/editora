import { expect, signUp, test } from "./fixtures";

test("dark editor fits descenders, targets blank space and offers comments on selection", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await signUp(page, "Editor Tester");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const title = page.getByLabel("Document title");
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable({ timeout: 30000 });
  await title.fill("Typography, gyp and j");
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(
    await title.evaluate(
      (el) => el.clientHeight / parseFloat(getComputedStyle(el).fontSize),
    ),
  ).toBeGreaterThan(1.25);
  await editor.fill("First");
  await editor.press("Enter");
  await page.keyboard.insertText("Last");
  const paragraphs = editor.locator("p");
  const first = await paragraphs.first().boundingBox();
  const last = await paragraphs.last().boundingBox();
  if (!first || !last) throw Error("Missing text");
  await page.mouse.click(first.x + 30, (first.y + first.height + last.y) / 2);
  await page.keyboard.insertText(" paragraph");
  await expect(paragraphs.first()).toHaveText("First paragraph");
  await title.focus();
  await page.mouse.click(last.x + 20, last.y + last.height + 100);
  await page.keyboard.insertText(" line");
  await expect(paragraphs.last()).toHaveText("Last line");
  await expect(paragraphs).toHaveCount(2);
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await editor.press("ControlOrMeta+a");
  const add = page.getByRole("button", { name: "Add comment", exact: true });
  await expect(add).toBeVisible();
  await add.click();
  const sheet = page.getByRole("dialog", { name: "Comments" });
  await expect(sheet.locator("blockquote")).toContainText("First paragraph");
  await sheet.getByLabel("Add a comment").fill("This is the selected text");
  await sheet.getByRole("button", { name: "Post comment" }).click();
  await expect(sheet.getByRole("article")).toContainText(
    "This is the selected text",
  );
});
