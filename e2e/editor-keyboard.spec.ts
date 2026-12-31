import { expect, signUp, test } from "./fixtures";

test("editing, sharing and export stay accessible on a narrow screen", async ({
  context,
  page,
}) => {
  await signUp(page, "Keyboard Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  await expect(page.locator(".tiptap-prose")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });

  const share = page.getByRole("button", { name: "Share", exact: true });
  const download = page.getByRole("button", { name: "Export .md" });
  await expect(share).toBeInViewport({ ratio: 1 });
  await expect(download).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("Read mode")).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await share.press("Enter");
  await page.getByRole("button", { name: "Copy workspace link" }).press("Enter");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(page.url());

  const mode = page.getByRole("button", { name: "Markdown source" });
  await mode.press("Enter");
  const source = page.getByLabel("Document markdown source");
  await source.fill("Keyboard draft");
  await source.selectText();
  await source.press("ControlOrMeta+b");
  await expect(source).toHaveValue("**Keyboard draft**");
  await source.press("ControlOrMeta+s");
  await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await mode.press("Enter");
  await expect(page.locator(".tiptap-prose strong")).toHaveText(
    "Keyboard draft",
  );

  const event = page.waitForEvent("download");
  await download.press("Enter");
  expect((await event).suggestedFilename()).toBe("Untitled.md");
});
