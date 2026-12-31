import { expect, signUp, test } from "./fixtures";

test("membership, workspace switching, deep links and content search stay in scope", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await browser.newPage();
  try {
    await signUp(owner, "Atlas Owner");
    await owner.getByRole("button", { name: "New document" }).first().click();
    await owner.waitForURL(/\/app\/doc\//);
    const sharedUrl = owner.url();
    await owner.getByLabel("Document title").fill("Field guide");
    await owner.locator(".tiptap-prose").fill("A zircon compass points north.");
    await expect(owner.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });

    await owner.getByRole("button", { name: "Open quick menu" }).click();
    const search = owner.waitForResponse("**/api/search");
    await owner.getByPlaceholder("Type a command or search…").fill("ZIRCON");
    const response = await search;
    expect(response.ok()).toBe(true);
    const { workspaceId } = response.request().postDataJSON();
    await expect(
      owner.getByRole("option", { name: /Field guide.*zircon compass/i }),
    ).toBeVisible();
    await owner.keyboard.press("Escape");

    await owner.getByRole("button", { name: "Switch workspace" }).click();
    await owner.getByRole("menuitem", { name: "Invite people" }).click();
    const link = owner.getByLabel("Invite link");
    await expect(link).toHaveValue(/\/join#[\w-]{22}$/);

    await signUp(page, "Nova Writer");
    await page.goto(await link.inputValue());
    // Viewing the invitation must not grant access through the search API.
    const unauthorized = await page.request.post("/api/search", {
      data: { workspaceId, query: "zircon" },
    });
    expect(await unauthorized.json()).toEqual({ matches: [] });
    await page.getByRole("button", { name: "Join workspace" }).click();
    await page.waitForURL(/\/app$/);
    const switcher = page.getByRole("button", { name: "Switch workspace" });
    await expect(switcher).toContainText("Atlas");
    await expect(
      page.getByRole("link", { name: /Field guide/ }).first(),
    ).toBeVisible();

    await switcher.click();
    await expect(
      page.getByRole("menuitem", { name: "Invite people" }),
    ).toHaveCount(0);
    await page.getByRole("menuitem", { name: /Nova/ }).click();
    await expect(switcher).toContainText("Nova");
    await page.reload();
    await expect(switcher).toContainText("Nova");
    await expect(page.getByText("Field guide")).toHaveCount(0);
    await page.getByRole("button", { name: "Open quick menu" }).click();
    const personal = page.waitForResponse("**/api/search");
    await page.getByPlaceholder("Type a command or search…").fill("zircon");
    expect(await (await personal).json()).toEqual({ matches: [] });
    await expect(page.getByText("No results found.")).toBeVisible();

    // A linked document wins over a different saved home workspace. Every
    // creation path must use the workspace being displayed in this tab.
    await page.goto(sharedUrl);
    await expect(switcher).toContainText("Atlas");
    await page.getByRole("button", { name: "New document" }).first().click();
    await expect(page).not.toHaveURL(sharedUrl);
    await page.getByLabel("Document title").fill("Shared appendix");
    await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
    await owner.reload();
    await expect(owner.locator('[data-slot="sidebar"]')).toContainText(
      "Shared appendix",
    );
    // The sidebar streams in before the editor. Wait for the original room
    // to reconnect and show the saved content after the workspace changed.
    const restored = owner.locator(".tiptap-prose");
    await expect(restored).toBeEditable();
    await expect(restored).toContainText("A zircon compass points north.");
  } finally {
    await owner.close();
  }
});
