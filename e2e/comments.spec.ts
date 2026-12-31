import { expect, signUp, test } from "./fixtures";

test("writers discuss a selection, mention a teammate and reopen a resolved thread", async ({
  page, browser,
}) => {
  test.setTimeout(90_000);
  await signUp(page, "Alex Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const url = page.url();
  const editor = page.locator(".tiptap-prose");
  await editor.fill("A passage with context");
  await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "Invite people" }).click();
  const input = page.getByLabel("Invite link");
  await expect(input).toHaveValue(/\/join#[\w-]{22}$/);
  const invitation = await input.inputValue();
  await page.keyboard.press("Escape");
  const other = await browser.newPage();
  try {
    await signUp(other, "Mira Editor");
    await other.goto(invitation);
    await other.getByRole("button", { name: "Join workspace" }).click();
    await other.waitForURL(/\/app$/);
    await other.goto(url);
    await expect(other.locator(".tiptap-prose")).toContainText("A passage with context");
    await page.bringToFront();
    await editor.press("ControlOrMeta+a");
    const trigger = page.getByRole("button", { name: "Comments", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "Comments" });
    await expect(sheet.locator("blockquote")).toHaveText("A passage with context");
    await sheet.getByLabel("Add a comment").fill("Can we clarify this?");
    await sheet.getByRole("button", { name: "Mention" }).click();
    await page.getByRole("menuitem", { name: "Mira Editor" }).click();
    await sheet.getByRole("button", { name: "Post comment" }).click();
    await expect(sheet.getByRole("article")).toContainText("@Mira Editor");
    await other.getByRole("button", { name: "Comments", exact: true }).click();
    const replies = other.getByRole("dialog", { name: "Comments" });
    await expect(replies).toContainText("Can we clarify this?");
    await replies.getByLabel("Reply", { exact: true }).fill("Yes, I will add an example.");
    await replies.getByRole("button", { name: "Post reply" }).click();
    await expect(sheet).toContainText("Yes, I will add an example.", { timeout: 10_000 });
    await sheet.getByRole("button", { name: "Resolve", exact: true }).click();
    await expect(replies.getByRole("article")).toHaveCount(0);
    await page.reload();
    await trigger.click();
    await sheet.getByText("Resolved", { exact: true }).click();
    await sheet.getByRole("button", { name: "Reopen" }).click();
    await expect(sheet.getByRole("article")).toHaveCount(0);
    await sheet.getByText("Open", { exact: true }).click();
    await sheet.getByRole("button", { name: "Show in document" }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("A passage with context");
  } finally {
    await other.close();
  }
});
