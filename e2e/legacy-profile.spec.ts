import postgres from "postgres";
import { encryptField } from "../src/db/encryption";
import { expect, test } from "./fixtures";

test("a legacy workspace requires verified email before linking", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Exercises only the loopback auth fixture and its local database",
  );
  const database = process.env.TEST_DATABASE_URL;
  if (
    !database ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(database).hostname)
  ) {
    throw new Error("Legacy fixture requires local PostgreSQL");
  }
  const sql = postgres(database, { max: 1, prepare: false });
  const id = crypto.randomUUID();
  const email = `legacy-${id}@example.com`;
  const workspaceId = crypto.randomUUID();
  const documentId = crypto.randomUUID();
  try {
    await sql`insert into "user" (id, name, email) values (
      ${id}, ${encryptField("user.name", "Original user")}, ${encryptField("user.email", email)}
    )`;
    await sql`insert into workspace (id, name, slug, created_by) values (
      ${workspaceId}, ${encryptField("workspace.name", "Original workspace")},
      ${encryptField("workspace.slug", workspaceId)}, ${id}
    )`;
    await sql`insert into workspace_member (workspace_id, user_id, role) values (${workspaceId}, ${id}, 'owner')`;
    await sql`insert into document (id, workspace_id, title, content_md, created_by, updated_by) values (
      ${documentId}, ${workspaceId}, ${encryptField("document.title", "Original draft")},
      ${encryptField("document.content_md", "Private legacy text")}, ${id}, ${id}
    )`;

    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("Returning user");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("supersecret1");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(
      page.getByRole("heading", { name: "Verify your email" }),
    ).toBeVisible({ timeout: 20_000 });
    await page.goto(`/app/doc/${documentId}`);
    await expect(page).toHaveURL(/\/verify-email$/);
    await expect(page.getByText("Original draft")).toHaveCount(0);
    await expect(page.getByText("Private legacy text")).toHaveCount(0);
    for (const path of ["/api/collab/ticket", "/api/search"]) {
      const response = await page.request.post(path, {
        data: { documentId, workspaceId, query: "draft" },
      });
      expect(response.status()).toBe(403);
      expect(await response.json()).toEqual({
        error: "email_verification_required",
      });
    }

    await page.getByRole("button", { name: "Send verification email" }).click();
    const input = page.getByLabel("Verification code");
    await input.fill("123456");
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByText(/could not be verified/i)).toBeVisible();
    const [unlinked] =
      await sql`select auth_user_id from "user" where id = ${id}`;
    expect(unlinked.auth_user_id).toBeNull();

    await input.fill("654321");
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText("Original draft").first()).toBeVisible();
    await page.goto(`/app/doc/${documentId}`);
    await expect(page.getByText("Private legacy text").first()).toBeVisible();
    const [linked] =
      await sql`select auth_user_id, email_verified from "user" where id = ${id}`;
    expect(linked.auth_user_id).toBeTruthy();
    expect(linked.email_verified).toBe(true);
  } finally {
    await sql`delete from "user" where id = ${id}`;
    await sql.end();
  }
});

test("a new password owner can verify before adding a second sign-in", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Loopback OTP service only",
  );
  const email = `legacy-${crypto.randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Password Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("supersecret1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/app$/);
  await page.getByRole("button", { name: /Account: Password Owner/ }).click();
  await page.getByRole("menuitem", { name: "Verify email" }).click();
  await page.getByRole("button", { name: "Send verification email" }).click();
  await page.getByLabel("Verification code").fill("654321");
  await page.getByRole("button", { name: "Verify code" }).click();
  await page.waitForURL(/\/app$/);
  await page.getByRole("button", { name: /Account: Password Owner/ }).click();
  await expect(
    page.getByRole("menuitem", { name: "Verify email" }),
  ).toHaveCount(0);
});

test("duplicate signup points to the existing sign-in without opening a workspace", async ({
  page,
}) => {
  await page.route("**/api/auth/sign-up/email", (route) =>
    route.fulfill({
      status: 422,
      json: {
        code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
        message: "User already exists",
      },
    }),
  );
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Existing account");
  await page.getByLabel("Email").fill("existing@example.com");
  await page.getByLabel("Password").fill("supersecret1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Sign in with the method you originally used",
  );
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(/sign-up/);
});
