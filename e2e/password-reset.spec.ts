import { expect, test } from "./fixtures";

test("password recovery rejects incorrect codes and resumes the sign-in destination", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_HOSTED_AUTH === "1" ||
      process.env.E2E_EXTERNAL_SERVER === "1",
    "Uses isolated email codes",
  );
  await page.goto("/sign-in?next=%2Fapp%2Fsettings");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/reset-password\?/);
  await page
    .getByLabel("Email", { exact: true })
    .fill("reset-" + crypto.randomUUID() + "@example.com");
  await page.getByRole("button", { name: "Send reset code" }).click();
  const code = page.getByLabel("Reset code", { exact: true });
  await code.fill("000000");
  await page.getByLabel("New password").fill("Example-only123");
  const submit = page.getByRole("button", {
    name: "Reset password",
    exact: true,
  });
  await submit.click();
  await expect(page.getByText(/Could not reset your password/)).toBeVisible();
  await code.fill("654321");
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "Password updated" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page).toHaveURL(/sign-in\?next=%2Fapp%2Fsettings/);
});
