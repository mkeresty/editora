import { expect, test } from "./fixtures";
import { createDocument } from "./room-fixture";

test("an interrupted tab can recover a separate copy without overwriting a shared edit", async ({
  page,
  context,
}) => {
  const url = await createDocument(page);
  const editor = page.locator(".tiptap-prose");
  await editor.fill("Shared starting point");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  const interrupted = await context.newPage();
  await interrupted.goto(url);
  const body = interrupted.locator(".tiptap-prose");
  await expect(body).toHaveText("Shared starting point");
  await context.setOffline(true);
  try {
    await expect(
      interrupted.getByText("Offline", { exact: true }),
    ).toBeVisible();
    await body.fill("Only on this device");
    await expect(interrupted.getByText("Draft on device")).toBeVisible();
    await interrupted.close();
  } finally {
    await context.setOffline(false);
  }

  await expect(page.getByText("Offline", { exact: true })).toBeHidden();
  await editor.fill("Shared text after reconnect");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.reload();
  await expect(editor).toHaveText("Shared text after reconnect");
  const review = page.getByRole("button", { name: "Review local draft" });
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Recover local draft" });
  await expect(dialog).toContainText("Only on this device");
  await dialog.getByRole("button", { name: "Restore as copy" }).click();
  await expect(review).toBeHidden();
  await expect(editor).toHaveText("Shared text after reconnect");
  await page
    .getByRole("link", { name: /\(recovered\)/ })
    .first()
    .click();
  await expect(editor).toHaveText("Only on this device");
  await page.goto(url);
  await expect(editor).toHaveText("Shared text after reconnect");
  await expect(review).toBeHidden();
});
