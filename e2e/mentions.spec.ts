import { expect, signUp, test } from "./fixtures";

test("a mentioned viewer opens the right thread and read state survives reload", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const viewer = await browser.newPage();
  try {
    await signUp(page, "Quinn Owner");
    await page.getByRole("button", { name: "New document" }).first().click();
    await page.waitForURL(/\/app\/doc\//);
    const documentUrl = page.url();
    const editor = page.locator(".tiptap-prose");
    await editor.fill("A paragraph for review");
    await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Switch workspace" }).click();
    await page.getByRole("menuitem", { name: "Invite people" }).click();
    const invite = page.getByRole("dialog");
    await invite.getByText("Can view", { exact: true }).click();
    const link = invite.getByLabel("Invite link");
    await expect(link).toHaveValue(/\/join#[\w-]{22}$/);
    await signUp(viewer, "Rowan Reviewer");
    await viewer.goto(await link.inputValue());
    await page.keyboard.press("Escape");
    await viewer.getByRole("button", { name: "Join workspace" }).click();
    await viewer.waitForURL(/\/app$/);

    await page.bringToFront();
    await editor.press("End");
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Comments" });
    await sheet.getByLabel("Add a comment").fill("Please review this wording.");
    await sheet.getByRole("button", { name: "Mention", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rowan Reviewer" }).click();
    await sheet.getByRole("button", { name: "Post comment" }).click();
    const thread = sheet.getByRole("article");
    await expect(thread).toContainText("Whole document");
    await expect(thread).toContainText("@Rowan Reviewer");
    const threadId = await thread.getAttribute("id");
    expect(threadId).toMatch(/^thread-/);

    await viewer.bringToFront();
    const inbox = viewer.getByRole("button", { name: /^Mentions/ });
    const account = viewer.getByRole("button", { name: /^Account:/ });
    await expect(inbox).toBeVisible();
    await expect(inbox).toHaveAttribute("title", /^Mentions/);
    await expect(inbox).toHaveText("");
    const bellBox = await inbox.boundingBox();
    const profileBox = await account.boundingBox();
    if (!bellBox || !profileBox) throw new Error("Missing profile controls");
    expect(bellBox.x).toBeGreaterThanOrEqual(profileBox.x + profileBox.width);
    expect(
      Math.abs(
        bellBox.y + bellBox.height / 2 - (profileBox.y + profileBox.height / 2),
      ),
    ).toBeLessThan(2);

    const list = viewer.getByRole("dialog", { name: "Mentions" });
    const item = list.getByRole("button", {
      name: /Please review this wording/,
    });
    await inbox.click();
    await expect(item).toContainText("Unread");
    await item.click();
    await expect(viewer).toHaveURL(documentUrl + "#" + threadId);
    const discussion = viewer.getByRole("dialog", { name: "Comments" });
    await expect(discussion.getByRole("article")).toContainText(
      "Please review this wording.",
    );
    await expect(discussion.getByLabel("Reply", { exact: true })).toHaveCount(
      0,
    );
    await viewer.keyboard.press("Escape");
    await expect(discussion).toBeHidden();

    await viewer.reload();
    await viewer.getByRole("button", { name: /Toggle sidebar/ }).click();
    await expect(inbox).toBeInViewport();
    await inbox.click();
    await expect(item).toBeVisible();
    await expect(item).not.toContainText("Unread");
    await item.click();
    await expect(discussion).toBeVisible();
    await expect(viewer).toHaveURL(documentUrl + "#" + threadId);
    await viewer.keyboard.press("Escape");
    await expect(discussion).toBeHidden();

    await viewer.getByRole("button", { name: "Version history" }).click();
    const history = viewer.getByRole("dialog", { name: "Version history" });
    await expect(
      history.getByRole("region", { name: "Version preview" }),
    ).toBeVisible();
    await expect(
      history.getByRole("button", { name: /checkpoint|restore/i }),
    ).toHaveCount(0);
    await viewer.goto("/app");
    const feed = viewer.getByRole("region", { name: "Workspace activity" });
    await expect(feed).toContainText("Quinn Owner saved version");
    await expect(feed).not.toContainText("Please review this wording.");
    await expect(feed).not.toContainText("A paragraph for review");
    await feed.getByRole("link", { name: /Quinn Owner commented on/ }).click();
    await expect(viewer).toHaveURL(documentUrl + "#" + threadId);
    await expect(discussion.getByRole("article")).toContainText(
      "Please review this wording.",
    );
  } finally {
    await viewer.close();
  }
});
