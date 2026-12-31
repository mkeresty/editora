import { expect, signUp, test } from "./fixtures";
import { invite, join } from "./room-fixture";

test("a first document can be created from the narrow workspace home", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await signUp(page, "Mobile Writer");
  const start = page.getByRole("region", { name: "Getting started" });
  await expect(start).toContainText("Use Share to invite a guest");
  await expect(start).toContainText("Open Comments");
  await expect(
    start.getByRole("button", { name: "Import Markdown" }),
  ).toBeInViewport();
  const create = start.getByRole("button", { name: "Create document" });
  await expect(create).toBeInViewport();
  await create.click();
  await page.waitForURL(/\/app\/doc\//);
  await expect(page.getByLabel("Document title")).toHaveValue("Untitled");
  await page.goto("/app");
  await expect(
    page.getByRole("heading", { name: "Recent documents" }),
  ).toBeVisible();
  await expect(start).toHaveCount(0);
});

test("the empty workspace offers Markdown import to editors and reading guidance to viewers", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage();
  try {
    await signUp(owner, "Home Owner");
    await signUp(page, "Home Reader");
    await join(page, await invite(owner, true));
    const start = page.getByRole("region", { name: "Getting started" });
    await expect(start).toContainText("follow the discussion in Comments");
    await expect(start.getByRole("button")).toHaveCount(0);
    await expect(start.getByRole("link")).toHaveCount(0);

    await owner.getByRole("button", { name: "Switch workspace" }).click();
    await owner.getByRole("menuitem", { name: "Invite people" }).click();
    const access = owner.getByRole("button", {
      name: "Access for Home Reader",
    });
    await access.click();
    await owner.getByRole("menuitemradio", { name: "Editor" }).click();
    await expect(access).toHaveText("Editor");
    await page.reload();
    await expect(start).toContainText("copy a link for workspace members");
    await expect(start.getByRole("link")).toHaveCount(0);
    const picker = page.waitForEvent("filechooser");
    await start.getByRole("button", { name: "Import Markdown" }).click();
    await (
      await picker
    ).setFiles({
      name: "Introduction.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Welcome"),
    });
    await page.waitForURL(/\/app\/doc\//);
    await expect(page.locator(".tiptap-prose h1")).toHaveText("Welcome");
    await owner.goto("/app");
    await expect(
      owner.getByRole("link", { name: /Introduction/ }).first(),
    ).toBeVisible();
  } finally {
    await owner.close();
  }
});
