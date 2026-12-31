import { test, expect, signUp } from "./fixtures";

test("owners can downgrade, restore and remove access from the invite dialog", async ({
  page,
  browser,
}) => {
  await signUp(page, "Workspace Owner");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const url = page.url();
  const documentId = url.split("/").at(-1);

  async function manage() {
    await page.getByRole("button", { name: "Switch workspace" }).click();
    await page.getByRole("menuitem", { name: "Invite people" }).click();
  }

  await manage();
  const link = page.getByRole("textbox", { name: "Invite link" });
  await expect(link).toHaveValue(/\/join#[\w-]{22}$/);
  const invite = await link.inputValue();
  await page.keyboard.press("Escape");

  const member = await browser.newPage();
  await signUp(member, "Test Writer");
  await member.goto(invite);
  await member.getByRole("button", { name: "Join workspace" }).click();
  await member.waitForURL(/\/app$/);

  await manage();
  const menu = page.getByRole("button", { name: "Access for Test Writer" });
  await expect(menu).toHaveText("Editor");
  await expect(
    page.getByRole("button", { name: "Access for Workspace Owner" }),
  ).toHaveCount(0);
  await menu.click();
  await page.getByRole("menuitemradio", { name: "Viewer" }).click();
  await expect(menu).toHaveText("Viewer");
  await member.goto(url);
  await expect(member.getByText("View only", { exact: true })).toBeVisible();
  await menu.click();
  await page.getByRole("menuitemradio", { name: "Editor" }).click();
  await expect(menu).toHaveText("Editor");
  await member.reload();
  await expect(member.locator(".tiptap-prose")).toBeEditable({
    timeout: 15_000,
  });

  const confirm = page.getByRole("alertdialog");
  await menu.click();
  await page.getByRole("menuitem", { name: "Remove access" }).click();
  await expect(confirm).toContainText("can rejoin");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(menu).toBeVisible();
  await menu.click();
  await page.getByRole("menuitem", { name: "Remove access" }).click();
  await confirm.getByRole("button", { name: "Remove access" }).click();
  // While the modal is open the roster is inert. Its inaccessible buttons
  // cannot establish that the removal has committed on the server.
  await expect(
    page.getByText("Workspace access removed.", { exact: true }),
  ).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Workspace members" }),
  ).toBeVisible();
  await expect(menu).toHaveCount(0);
  const denied = await member.request.post("/api/collab/ticket", {
    data: { documentId },
  });
  expect(denied.status()).toBe(404);
  await member.close();
});
