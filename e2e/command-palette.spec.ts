import { expect, test, type Page } from "@playwright/test";
import { test as pageErrorTest } from "./fixtures";

/**
 * Presses a shortcut and retries until the app reacts. Right after navigation
 * the client bundle may still be hydrating, so the first keypress can land
 * before the global key listener exists — especially on slower CI machines.
 */
async function pressUntil(page: Page, combo: string, appears: () => void) {
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.keyboard.press(combo);
    try {
      await appears();
      return;
    } catch {
      // Not hydrated yet — try again after a beat.
      await page.waitForTimeout(250);
    }
  }
  // Final assertion for a clear failure message.
  await appears();
}

async function signUp(page: Page, name: string): Promise<void> {
  await page.goto("/sign-up");
  const email = `${name}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@example.com`;
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("supersecret1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/app$/);
}

test.describe("command palette", () => {
  pageErrorTest(
    "⌘K opens the palette and runs without page errors",
    async ({ page }) => {
      await signUp(page, "palette");

      const dialog = page.getByRole("dialog");
      await pressUntil(page, "ControlOrMeta+k", () =>
        expect(dialog).toBeVisible(),
      );
      await expect(
        dialog.getByPlaceholder("Type a command or search…"),
      ).toBeVisible();

      // Filtering works.
      await dialog.getByPlaceholder("Type a command or search…").fill("focus");
      await expect(
        dialog.getByRole("option", { name: /focus mode/i }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    },
  );

  pageErrorTest("⌘P quick-open lists documents", async ({ page }) => {
    await signUp(page, "quickopen");

    // Give the palette something to find.
    await page.getByRole("button", { name: "New document" }).first().click();
    await page.waitForURL(/\/app\/doc\//);
    const editor = page.locator(".tiptap-prose");
    await editor.click();
    await editor.fill("");
    await editor.type("# Palette bait");

    const dialog = page.getByRole("dialog");
    await pressUntil(page, "ControlOrMeta+p", () =>
      expect(dialog).toBeVisible(),
    );
    await expect(dialog.getByPlaceholder("Jump to document…")).toBeVisible();
  });

  pageErrorTest("⌘/ opens the shortcuts help screen", async ({ page }) => {
    await signUp(page, "help");

    const dialog = page.getByRole("dialog");
    await pressUntil(page, "ControlOrMeta+/", () =>
      expect(dialog).toBeVisible(),
    );
    await expect(
      dialog.getByRole("heading", { name: "Keyboard shortcuts" }),
    ).toBeVisible();
  });
});

pageErrorTest(
  "quick menu preserves selections and opens document actions",
  async ({ page }) => {
    await signUp(page, "keyboard");
    await page.getByRole("button", { name: "New document" }).first().click();
    const editor = page.locator(".tiptap-prose");
    await editor.fill("Selected words");
    await page.keyboard.press("ControlOrMeta+a");
    async function run(query: string, name: RegExp) {
      await page.keyboard.press("ControlOrMeta+k");
      const box = page.getByPlaceholder("Type a command or search…");
      await box.pressSequentially(query);
      await expect(page.getByRole("option", { name })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await page.keyboard.press("Enter");
      await expect(box).toBeHidden();
    }
    await run("Bold", /^Bold/);
    await expect(editor.locator("strong")).toHaveText("Selected words");
    await run(":hl", /Heading level/);
    await expect(
      page.getByRole("menuitemradio", { name: "Heading 1" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await page.keyboard.press("ControlOrMeta+Alt+k");
    await expect(page.getByLabel("Link URL")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Link URL")).toBeHidden();
    await run(":rn", /Rename document/);
    await expect(page.getByLabel("Document title")).toBeFocused();
    await run(":dd", /Delete document/);
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await run("Comment on", /Comment on/);
    await expect(page.getByRole("dialog", { name: "Comments" })).toBeVisible();
  },
);

pageErrorTest(
  "GitHub has workspace navigation, responsive layout and keyboard commands",
  async ({ page }) => {
    test.skip(
      process.env.E2E_EXTERNAL_SERVER === "1" ||
        process.env.E2E_HOSTED_AUTH === "1",
      "Local GitHub fixture",
    );
    await signUp(page, "navigation");
    await expect(
      page.getByRole("link", { name: "GitHub files" }),
    ).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Alt+g");
    const heading = page.getByRole("heading", { name: "GitHub files" });
    await expect(heading).toBeVisible();
    const inset = await page.getByRole("main").boundingBox();
    const title = await heading.locator("..").boundingBox();
    expect(
      Math.abs(title!.x + title!.width / 2 - inset!.x - inset!.width / 2),
    ).toBeLessThan(2);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByPlaceholder("Type a command or search…").fill(":go");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "GitHub only" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375);
  },
);

pageErrorTest(
  "feedback opens from the sidebar and quick menu without sending private data",
  async ({ page }) => {
    await signUp(page, "feedback");
    const feedback = page.getByRole("dialog", { name: "Send feedback" });
    const trigger = page.getByRole("button", { name: "Send feedback" });
    await trigger.click();
    await expect(feedback).toBeVisible();
    const mail = feedback.getByRole("link", { name: "Open email app" });
    await expect(mail).toHaveAttribute(
      "href",
      "mailto:hello@editora.sh?subject=Editora%20feedback",
    );
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text;
          },
        },
      });
    });
    await feedback.getByRole("button", { name: "Copy address" }).click();
    await expect(page.locator("body")).toHaveAttribute(
      "data-copied",
      "hello@editora.sh",
    );
    await page.keyboard.press("Escape");
    await expect(feedback).toBeHidden();

    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByPlaceholder("Type a command or search…");
    await search.fill("report a bug");
    await expect(
      page.getByRole("option", { name: /Send feedback/ }),
    ).toBeVisible();
    await search.fill(":fb");
    await search.press("Enter");
    await expect(feedback).toBeVisible();
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole("button", { name: /Toggle sidebar/ }).click();
    await trigger.click();
    await expect(feedback).toBeVisible();
    await expect(feedback.getByText("hello@editora.sh")).toBeVisible();
    await expect(mail).toBeInViewport();
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    await feedback.getByRole("button", { name: "Copy address" }).click();
    await expect(
      page.getByText("Select the email address and copy it manually."),
    ).toBeVisible();
    await feedback.getByRole("button", { name: "Close" }).click();
    await expect(feedback).toBeHidden();
  },
);
