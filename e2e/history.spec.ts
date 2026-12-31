import { expect, signUp, test } from "./fixtures";

test("restoring history checks for intervening edits and preserves the displaced draft", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await signUp(page, "Taylor Author");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const editor = page.locator(".tiptap-prose");
  const title = page.getByLabel("Document title");
  const saved = page.getByText(/Saved \d/);
  const history = page.getByRole("button", { name: "Version history" });
  const dialog = page.getByRole("dialog", { name: "Version history" });
  const preview = dialog.getByRole("region", { name: "Version preview" });
  const restore = dialog.getByRole("button", { name: "Restore version" });
  const confirm = page.getByRole("button", { name: "Confirm restore" });

  await title.fill("Original guide");
  await editor.fill("Start with a compass");
  await expect(saved).toBeVisible({ timeout: 20_000 });
  await history.click();
  await dialog.getByRole("button", { name: "Save checkpoint" }).click();
  await expect(page.getByText(/Checkpoint saved as version/)).toBeVisible();
  await expect(preview).toContainText("matches the current document");
  await expect(restore).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await title.fill("Updated guide");
  await editor.fill("Start with a map");
  await expect(saved).toBeVisible({ timeout: 20_000 });
  await history.click();
  await expect(preview).toContainText("Start with a compass");
  await expect(preview).toContainText("Start with a map");
  await expect(preview).toContainText("Updated guide");
  await restore.click();
  await expect(confirm).toBeEnabled();

  // A new update can arrive while the confirmation UI is open.
  const peer = await context.newPage();
  try {
    await peer.goto(page.url());
    const peerEditor = peer.locator(".tiptap-prose");
    await expect(peerEditor).toContainText("Start with a map");
    const peerTitle = peer.getByLabel("Document title");
    await expect(peerTitle).toHaveValue("Updated guide");
    await peerEditor.fill("Use the stars instead");
    await expect(confirm).toBeDisabled({ timeout: 15_000 });
    await expect(peer.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel" })
      .click();
    await expect(preview).toContainText("Use the stars instead");
    await restore.click();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(editor).toContainText("Start with a compass");
    await expect(peerEditor).toContainText("Start with a compass");
    await expect(title).toHaveValue("Original guide");
    await expect(peerTitle).toHaveValue("Original guide", { timeout: 15_000 });
    await expect(saved).toBeVisible({ timeout: 20_000 });
  } finally {
    await peer.close();
  }

  await page.reload();
  await expect(title).toHaveValue("Original guide");
  await expect(editor).toContainText("Start with a compass");
  await history.click();
  await expect(preview).toContainText("Use the stars instead");
  await expect(preview).toContainText("Updated guide");
});
