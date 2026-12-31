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

test("imported tables and image references survive shared editing without fetching images", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("https://images.example.test/**", async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  await signUp(page, "Markdown Editor");
  const metadata = "---\ntitle: Roadmap\n---";
  const image = "![Diagram](https://images.example.test/diagram.png)";
  const badge =
    "[![Badge](https://images.example.test/badge.png)](https://example.test)";
  const table = "| Name | Count |\n| :--- | ---: |\n| 木 | 42 |";
  const markdown = [
    metadata,
    image,
    "Before **bold** " + badge + " after.",
    table,
    "Last paragraph",
  ].join("\n\n");
  await upload(page, "Portable.md", Buffer.from(markdown));
  await page.waitForURL(/\/app\/doc\//);

  const editor = page.locator(".tiptap-prose");
  await expect(editor.locator("pre[data-markdown-block]")).toHaveText([
    metadata,
    table,
  ]);
  await expect(editor.locator("span[data-markdown-image]")).toHaveText([
    image,
    badge,
  ]);
  await expect(editor.locator("p").filter({ hasText: "Before" })).toHaveText(
    "Before bold " + badge + " after.",
  );
  await expect(editor.locator("strong")).toHaveText("bold");
  await expect(editor.locator("img[src]")).toHaveCount(0);

  await editor.getByText("Last paragraph").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" edited");
  await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(editor).toContainText("Last paragraph edited");
  await page.getByRole("button", { name: "Markdown source" }).click();
  await expect(page.getByLabel("Document markdown source")).toHaveValue(
    markdown + " edited",
  );
  expect(requests).toEqual([]);
});
