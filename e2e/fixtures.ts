import { test as base, expect, type Page } from "@playwright/test";

/**
 * Fails any test whose page throws an uncaught runtime error
 * (e.g. missing provider context, hydration crashes).
 */
/* eslint-disable react-hooks/rules-of-hooks -- Playwright fixtures use `use`, not React */
export const test = base.extend({
  page: async ({ page }, use) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      const message = error.message ?? String(error);
      // Browser wallet extensions inject scripts into every page; not our bugs.
      if (/chrome-extension:|StacksProvider/i.test(message)) return;
      pageErrors.push(message);
    });
    await use(page);
    expect(pageErrors, "uncaught page errors").toEqual([]);
  },
});

export { expect };

export async function signUp(page: Page, name: string): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("supersecret1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/app$/);
  return email;
}
