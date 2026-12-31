import { expect, signUp, test } from "./fixtures";

test("Comments works on a blank document and can attach to a paragraph without highlighting", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await signUp(page, "Alex Morgan");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable({ timeout: 30000 });
  const comments = page.getByRole("button", { name: "Comments", exact: true });
  const panel = page.getByRole("dialog", { name: "Comments" });
  const compose = panel.getByLabel("Add a comment");
  const post = panel.getByRole("button", { name: "Post comment" });
  await comments.click();
  await expect(compose).toBeFocused();
  await expect(post).toBeDisabled();
  await expect(compose).toHaveJSProperty("required", false);
  await compose.press("ControlOrMeta+Enter");
  await expect(panel.getByRole("article")).toHaveCount(0);
  await expect(
    panel.getByText("Whole document", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Request copyedit" }),
  ).toHaveCount(0);
  await compose.fill("Should we add a section on offline editing?");
  await post.click();
  const whole = panel.getByRole("article", {
    name: "Whole document discussion",
  });
  await expect(whole).toContainText("Should we add");
  await expect(whole.getByText("Show in document")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByLabel("Document title").fill("Writing together");
  await editor.fill("A shared draft");
  await editor.press("Enter");
  await page.keyboard.insertText("Each person can keep writing offline.");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.reload();
  const paragraph = editor.locator("p").last();
  await expect(paragraph).toHaveText("Each person can keep writing offline.");
  await paragraph.click();
  await comments.click();
  await expect(whole).toContainText("Should we add");
  await expect(
    panel.getByRole("button", { name: "Whole document", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await compose.fill("Can we explain when changes sync?");
  await panel.getByRole("button", { name: "Current paragraph" }).click();
  await expect(compose).toHaveValue("Can we explain when changes sync?");
  await expect(panel.locator("blockquote")).toHaveText(
    "Each person can keep writing offline.",
  );
  await expect(panel.locator("blockquote")).toHaveCSS(
    "border-left-width",
    "0px",
  );
  await post.click();
  const reply = panel.getByRole("article", {
    name: /Discussion on Each person/,
  });
  await expect(reply).toContainText("Can we explain");
  await expect(reply.locator("blockquote")).toHaveCSS(
    "border-left-width",
    "0px",
  );
  await reply.getByRole("button", { name: "Show in document" }).click();
  await expect(panel).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("Each person can keep writing offline.");
});
