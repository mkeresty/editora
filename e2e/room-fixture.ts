import type { Locator, Page } from "@playwright/test";
import { expect, signUp } from "./fixtures";

export async function placeAtEnd(editor: Locator) {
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

export async function createDocument(page: Page) {
  await signUp(page, "Alice Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  await expect(page.locator(".tiptap-prose")).toBeEditable({ timeout: 30_000 });
  return page.url();
}

export async function invite(page: Page, viewer = false) {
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

export async function join(page: Page, link: string) {
  await page.goto(link);
  await page.getByRole("button", { name: "Join workspace" }).click();
  await page.waitForURL(/\/app$/);
}
