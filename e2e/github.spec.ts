import { expect, signUp, test } from "./fixtures";

test("owners can start repository authorization without exposing a secret or sending a workspace ID to GitHub", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Requires the local GitHub App configuration",
  );
  await signUp(page, "Repository Owner");
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await page.getByRole("menuitem", { name: "Import from GitHub" }).click();
  await expect(
    page.getByText(/including people without repository access/),
  ).toBeVisible();
  const workspace = new URL(page.url()).searchParams.get("workspaceId");
  expect(workspace).toBeTruthy();
  await page.route("https://github.com/**", (route) =>
    route.fulfill({ status: 200, body: "Provider fixture" }),
  );
  const authorization = page.waitForResponse("**/api/github/connect");
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  const start = await authorization;
  expect(start.status()).toBe(303);
  const dest = new URL(start.headers().location);
  expect(dest.origin + dest.pathname).toBe(
    "https://github.com/login/oauth/authorize",
  );
  expect(dest.searchParams.get("client_id")).toEqual("fixture-client");
  expect(dest.searchParams.get("code_challenge_method")).toBe("S256");
  expect(dest.href).not.toContain(workspace);
  expect(dest.href).not.toContain("fixture-secret");
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "github_oauth_state",
  );
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.value).not.toContain(dest.searchParams.get("state"));
  await page.waitForURL("https://github.com/**");
  await page.goto("/api/github/callback?state=wrong&code=unused");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "authorization failed",
  );
  expect(page.url()).not.toContain("unused");
});

test("anonymous document links retain their local destination through sign-in", async ({
  page,
}) => {
  const path = "/app/doc/" + crypto.randomUUID();
  await page.goto(path);
  await expect(page).toHaveURL(/\/sign-in\?/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(path);
});
