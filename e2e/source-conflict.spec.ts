import { expect, signUp, test } from "./fixtures";

test("a disconnected Markdown draft cannot replace newer shared edits", async ({
  browser,
  context,
  page,
}) => {
  await signUp(page, "Source Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  await page.locator(".tiptap-prose").fill("Original paragraph");
  await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });

  // Use a separate network context for a second tab with the same identity.
  const other = await browser.newContext({
    storageState: await context.storageState(),
  });
  try {
    const peer = await other.newPage();
    await peer.goto(page.url());
    const peerEditor = peer.locator(".tiptap-prose");
    await expect(peerEditor).toContainText("Original paragraph");

    await page.bringToFront();
    await page.getByRole("button", { name: "Markdown source" }).click();
    const source = page.getByLabel("Document markdown source");
    await expect(source).toHaveValue(/Original paragraph/);
    await context.setOffline(true);
    await expect(
      page.getByRole("status").filter({ hasText: "Offline" }),
    ).toBeVisible();
    await source.fill("My unsubmitted draft");
    await peerEditor.fill("New shared paragraph");
    await expect(peer.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Unsaved changes")).toBeVisible();

    await context.setOffline(false);
    const conflict = page.getByRole("alertdialog");
    await expect(conflict).toContainText("The shared document changed", {
      timeout: 15_000,
    });
    await expect(source).toHaveValue("My unsubmitted draft");
    await expect(peerEditor).toHaveText("New shared paragraph");

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.bringToFront();
    await conflict
      .getByRole("button", { name: "Copy draft and load latest" })
      .click();
    await expect(source).toHaveValue(/New shared paragraph/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "My unsubmitted draft",
    );

    await source.fill("New shared paragraph\n\nMy unsubmitted draft");
    await expect(peerEditor).toContainText("My unsubmitted draft", {
      timeout: 15_000,
    });
    await expect(peerEditor).toContainText("New shared paragraph");
    await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  } finally {
    await context.setOffline(false);
    await other.close();
  }
});
