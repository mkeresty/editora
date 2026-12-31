import type { Page } from "@playwright/test";

import { expect, signUp, test } from "./fixtures";

async function upload(page: Page, name: string, buffer: Buffer) {
  await page.getByRole("button", { name: "Switch workspace" }).click();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Import Markdown" }).click();
  await (await picker).setFiles({ name, buffer, mimeType: "text/markdown" });
}

test("a local Markdown import opens a new document and never replaces a matching title", async ({
  page,
}) => {
  await signUp(page, "Markdown Writer");
  await upload(page, "Invalid.md", Buffer.from([0xc3, 0x28]));
  await expect(page.getByText("Choose a UTF-8 Markdown file.")).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);

  await upload(
    page,
    "Design.v2.markdown",
    Buffer.from("# Release plan\n\nKeep **all** changes."),
  );
  await page.waitForURL(/\/app\/doc\//);
  const first = page.url();
  await expect(page.getByLabel("Document title")).toHaveValue("Design.v2");
  await expect(page.locator(".tiptap-prose h1")).toHaveText("Release plan");
  await expect(page.locator(".tiptap-prose strong")).toHaveText("all");
  await expect(page.locator('[data-slot="sidebar"]')).toContainText(
    "Design.v2",
  );

  await upload(page, "Design.v2.md", Buffer.from("Separate draft"));
  await expect(page).not.toHaveURL(first);
  await expect(page.locator(".tiptap-prose")).toContainText("Separate draft");
  await expect(
    page
      .locator('[data-slot="sidebar"]')
      .getByRole("link", { name: "Design.v2" }),
  ).toHaveCount(2);
  await page.goto(first);
  await expect(page.locator(".tiptap-prose h1")).toHaveText("Release plan");
  await expect(page.locator(".tiptap-prose")).not.toContainText(
    "Separate draft",
  );
});
