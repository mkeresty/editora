import { expect, signUp, test } from "./fixtures";

test("a delayed rename cannot overwrite a teammate's title without a decision", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await signUp(page, "Morgan Writer");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const title = page.getByLabel("Document title");
  await expect(title).toBeVisible();
  const peer = await context.newPage();
  const peerTitle = peer.getByLabel("Document title");
  try {
    await peer.goto(page.url());
    await expect(peerTitle).toBeVisible();

    for (const choice of ["Use shared title", "Keep my title"]) {
      // Hold the first tab's save in transit until the other tab commits.
      const local = "In transit " + choice;
      const shared = "Peer edit " + choice;
      let release!: () => void;
      const delay = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/app/doc/**", async (route) => {
        if (route.request().postData()?.includes(local)) await delay;
        await route.continue();
      });
      try {
        const sent = page.waitForRequest((request) =>
          Boolean(request.postData()?.includes(local)),
        );
        await title.fill(local);
        await title.blur();
        await sent;
        await peerTitle.fill(shared);
        await peerTitle.blur();
        await expect(peer.locator('[data-slot="sidebar"]')).toContainText(
          shared,
          { timeout: 15_000 },
        );
      } finally {
        release();
      }
      const conflict = page.getByRole("alert").filter({
        has: page.getByRole("button", { name: choice }),
      });
      await expect(conflict).toContainText(shared);
      await expect(conflict).toBeVisible();
      await expect(title).toHaveValue(local);
      await expect(peerTitle).toHaveValue(shared);
      await conflict.getByRole("button", { name: choice }).click();
      await expect(conflict).toBeHidden();
      const resolved = choice === "Use shared title" ? shared : local;
      await expect(title).toHaveValue(resolved);
      await expect(peerTitle).toHaveValue(resolved, { timeout: 15_000 });
      await expect(page.locator('[data-slot="sidebar"]')).toContainText(
        resolved,
        { timeout: 15_000 },
      );
      await page.unroute("**/app/doc/**");
    }
    await page.reload();
    await expect(title).toHaveValue("In transit Keep my title");
  } finally {
    await peer.close();
  }
});
