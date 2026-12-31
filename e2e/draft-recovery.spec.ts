import type { Page } from "@playwright/test";
import { documentText, expect, test } from "./fixtures";
import { createDocument } from "./room-fixture";

async function encryptedCopies(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const database = indexedDB.open("editora-local-drafts");
        database.onerror = () => reject(database.error);
        database.onsuccess = () => {
          const db = database.result;
          const rows = db.transaction("drafts").objectStore("drafts").getAll();
          rows.onerror = () => reject(rows.error);
          rows.onsuccess = () => {
            db.close();
            const encrypted = rows.result.every(
              (row) =>
                row.sealed instanceof ArrayBuffer &&
                row.iv instanceof Uint8Array &&
                !("title" in row || "contentMd" in row || "key" in row),
            );
            resolve(encrypted ? rows.result.length : -1);
          };
        };
      }),
  );
}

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
  await expect(body).toBeEditable();
  await expect.poll(() => documentText(body)).toBe("Shared starting point");
  await context.setOffline(true);
  try {
    await expect(
      interrupted.getByRole("button", { name: "Retry connection" }),
    ).toBeVisible();
    await body.fill("Only on this device");
    await expect(interrupted.getByText("Draft on device")).toBeVisible();
    await page.bringToFront();
    await expect(
      page.getByRole("button", { name: "Retry connection" }),
    ).toBeVisible();
    await editor.fill("Shared text after reconnect");
    await expect(page.getByText("Draft on device")).toBeVisible();
    await expect.poll(() => encryptedCopies(page)).toBe(2);
    await interrupted.close();
  } finally {
    await context.setOffline(false);
  }

  await expect(
    page.getByRole("button", { name: "Retry connection" }),
  ).toBeHidden();
  await expect.poll(() => encryptedCopies(page)).toBe(1);
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  await page.reload();
  await expect(editor).toHaveText("Shared text after reconnect");
  const review = page.getByRole("button", { name: "Review local draft" });
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Recover local draft" });
  await expect(dialog).toContainText("Only on this device");
  await dialog.getByRole("button", { name: "Restore as copy" }).click();
  await expect(review).toBeHidden();
  await expect.poll(() => encryptedCopies(page)).toBe(0);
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
