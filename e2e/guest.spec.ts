import { expect, signUp, test } from "./fixtures";

test("a single-use document invitation shows saved edits without room or workspace access and can be revoked", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  await signUp(page, "Private Owner");
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.waitForURL(/\/app\/doc\//);
  const documentId = page.url().split("/").at(-1)!;
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable({ timeout: 30000 });
  await editor.pressSequentially("Guest draft");
  await expect(page.getByText(/Saved \d/)).toBeVisible();
  const share = page.getByRole("button", { name: "Share", exact: true });
  await share.click();
  await page.getByRole("button", { name: "Create guest link" }).click();
  const field = page.getByLabel("Guest link", { exact: true });
  await expect(field).toHaveValue(/\/guest#[\w-]{22}$/);
  const invitation = await field.inputValue();
  const token = new URL(invitation).hash.slice(1);
  await page.keyboard.press("Escape");
  const guest = await browser.newPage();
  let leaked = false;
  let openedRoom = false;
  guest.on("request", (request) => {
    leaked ||=
      request.url().includes(token) ||
      Boolean(request.headers().referer?.includes(token));
  });
  guest.on("websocket", (ws) => {
    openedRoom ||= !ws.url().includes("_next");
  });
  try {
    await guest.goto(invitation);
    await expect(guest).toHaveURL(/\/sign-in\?next=%2Fguest%2Faccept$/);
    const pending = (await guest.context().cookies()).find(
      (c) => c.name === "pending_guest",
    );
    expect(pending?.httpOnly).toBe(true);
    expect(pending?.path).toBe("/guest/accept");
    expect(pending?.value.includes(token)).toBe(false);
    await guest.getByRole("link", { name: "Create one" }).click();
    await guest.getByLabel("Name").fill("Guest Reader");
    await guest
      .getByLabel("Email")
      .fill(`e2e-${crypto.randomUUID()}@example.com`);
    await guest.getByLabel("Password").fill(crypto.randomUUID() + "Aa1!");
    await guest.getByRole("button", { name: "Create account" }).click();
    await expect(guest).toHaveURL(/\/guest\/accept$/);
    await guest.getByRole("button", { name: "Accept and read" }).click();
    await expect(guest).toHaveURL(/\/guest\/read\//);
    const grantId = guest.url().split("/").at(-1)!;
    const api = "/api/guest/" + grantId;
    const body = guest.getByRole("article");
    await expect(body).toContainText("Guest draft");
    await expect(
      guest.getByRole("button", {
        name: /Switch workspace|Comments|Share|New document/,
      }),
    ).toHaveCount(0);
    expect(await guest.content()).not.toContain("Private Owner");
    expect((await page.request.get(api)).status()).toBe(404);
    const snapshot = await guest.request.get(api);
    expect(snapshot.headers()["cache-control"]).toContain("no-store");
    expect(Object.keys(await snapshot.json()).sort()).toEqual([
      "contentMd",
      "title",
    ]);
    expect(
      (
        await guest.request.post("/api/collab/ticket", { data: { documentId } })
      ).status(),
    ).toBe(404);
    await editor.press("End");
    await editor.pressSequentially(" updated");
    await expect(body).toContainText("updated", { timeout: 18000 });
    expect(openedRoom).toBe(false);
    expect(leaked).toBe(false);
    await share.click();
    await page.getByRole("button", { name: "Revoke Guest Reader" }).click();
    await expect(guest.getByText(/Access unavailable/)).toBeVisible({
      timeout: 18000,
    });
    await expect(body).toHaveCount(0);
    expect((await guest.request.get(api)).status()).toBe(404);
    await guest.goto(invitation);
    await guest.getByRole("button", { name: "Accept and read" }).click();
    await expect(
      guest.getByRole("heading", { name: "Invitation unavailable" }),
    ).toBeVisible();
  } finally {
    await guest.close();
  }
});
