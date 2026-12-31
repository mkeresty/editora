import { expect, signUp, test } from "./fixtures";

test("a fragment invitation survives account creation without credentials in request URLs", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await signUp(page, "Arden Owner");
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "Invite people" }).click();
  const field = page.getByLabel("Invite link");
  await expect(field).toHaveValue(/\/join#[\w-]{22}$/);
  const invite = await field.inputValue();
  const token = new URL(invite).hash.slice(1);
  const guest = await browser.newPage();
  try {
    let leaked = false;
    guest.on("request", (request) => {
      leaked ||=
        request.url().includes(token) ||
        Boolean(request.headers().referer?.includes(token));
    });
    const prepared = guest.waitForResponse("**/join/prepare");
    await guest.goto(invite);
    const exchange = await prepared;
    expect(exchange.status()).toBe(303);
    expect(exchange.headers()["cache-control"]).toContain("no-store");
    expect(exchange.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(guest).toHaveURL(/\/sign-in\?next=%2Fapp%2Fjoin$/);
    const pending = async () =>
      (await guest.context().cookies()).find(
        (cookie) => cookie.name === "pending_invite",
      );
    const cookie = await pending();
    expect(cookie?.path).toBe("/app/join");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.value.includes(token)).toBe(false);

    await guest.getByRole("link", { name: "Create one" }).click();
    await guest.getByLabel("Name").fill("Guest Writer");
    await guest
      .getByLabel("Email")
      .fill(`e2e-${crypto.randomUUID()}@example.com`);
    await guest.getByLabel("Password").fill("supersecret1");
    await guest.getByRole("button", { name: "Create account" }).click();
    await expect(guest).toHaveURL(/\/app\/join$/);
    const join = guest.getByRole("button", { name: "Join workspace" });
    await expect(join).toBeVisible();
    expect((await guest.content()).includes(token)).toBe(false);
    await join.click();
    await guest.waitForURL(/\/app$/);
    expect(await pending()).toBeUndefined();
    expect(leaked).toBe(false);

    // The legacy URL necessarily discloses the credential on its first GET,
    // but no subsequent preview URL or sign-in redirect needs the credential.
    await guest.goto("/app/join/" + token);
    await expect(guest).toHaveURL(/\/app\/join$/);
    await expect(
      guest.getByRole("button", { name: "Open workspace" }),
    ).toBeVisible();
    await guest.getByRole("button", { name: "Cancel" }).click();
    await guest.waitForURL(/\/app$/);
    expect(await pending()).toBeUndefined();

    const manual = await browser.newPage({
      javaScriptEnabled: false,
      storageState: await guest.context().storageState(),
    });
    try {
      await manual.goto(invite);
      await manual.getByLabel("Invitation link").fill(invite);
      await manual.getByRole("button", { name: "Review invitation" }).click();
      await expect(manual).toHaveURL(/\/app\/join$/);
      await expect(
        manual.getByRole("button", { name: "Open workspace" }),
      ).toBeVisible();
    } finally {
      await manual.close();
    }
    await guest.goto("/join#malformed");
    await expect(
      guest.getByText(/This invite link is not valid/),
    ).toBeVisible();
  } finally {
    await guest.close();
  }
});
