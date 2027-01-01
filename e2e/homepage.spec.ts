import { readFile } from "node:fs/promises";

import { expect, test } from "./fixtures";

for (const [width, colorScheme] of [
  [1280, "light"],
  [390, "dark"],
] as const) {
  test(`anonymous editing, export and reset stay in the browser at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme });
    const marker = crypto.randomUUID();
    const leaks: string[] = [];
    page.on("request", (request) => {
      if (
        request.url().includes(marker) ||
        request.postDataBuffer()?.includes(marker) ||
        JSON.stringify(request.headers()).includes(marker)
      )
        leaks.push(request.method());
    });
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (payload.includes(marker)) leaks.push("socket");
      });
    });

    await page.goto("/");
    await expect(page).toHaveTitle(/Markdown.*two-way GitHub sync/);
    await expect(
      page.getByRole("link", { name: "Try without signing up" }),
    ).toHaveAttribute("href", "#demo");
    await expect(
      page.getByRole("link", { name: "Open source on GitHub" }),
    ).toHaveAttribute("href", "https://github.com/mkeresty/editora");
    await expect(
      page.getByRole("link", { name: "MIT License" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/mkeresty/editora/blob/main/LICENSE",
    );
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in",
    );
    await expect(
      page.getByRole("link", { name: "Create a workspace" }),
    ).toHaveAttribute("href", "/sign-up");
    const demo = page.getByRole("region", { name: "Try Editora" });
    const title = demo.getByLabel("Document title", { exact: true });
    const editor = demo.locator(".tiptap-prose");
    const source = demo.getByLabel("Document markdown source");
    const button = (name: string) =>
      demo.getByRole("button", { name, exact: true });
    const checkWidth = async () => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    };
    await demo.scrollIntoViewIfNeeded();
    await expect(editor).toBeEditable();
    await checkWidth();
    const initialTitle = await title.inputValue();
    const sample = await editor.innerText();
    expect(sample.trim()).not.toBe("");
    await title.fill("Demo " + marker);
    await editor.fill("Draft " + marker);
    await button("Markdown").click();
    await expect(source).toHaveValue(new RegExp(marker));
    await source.fill(`## Notes\n\n**${marker}**`);
    await checkWidth();
    await button("Formatted").click();
    await expect(editor.locator("h2")).toHaveText("Notes");
    await expect(editor.locator("strong")).toHaveText(marker);

    await page.reload();
    await demo.scrollIntoViewIfNeeded();
    await expect(title).toHaveValue("Demo " + marker);
    await expect(editor.locator("strong")).toHaveText(marker);
    const download = page.waitForEvent("download");
    await button("Download Markdown").click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.md$/i);
    expect(await readFile(await file.path(), "utf8")).toContain(
      `**${marker}**`,
    );

    await button("Reset demo").click();
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(title).toHaveValue(initialTitle);
    await expect(editor).toHaveText(sample, { useInnerText: true });
    await page.reload();
    await demo.scrollIntoViewIfNeeded();
    await expect(editor).toBeEditable();
    await expect(title).toHaveValue(initialTitle);
    await expect(editor).toHaveText(sample, { useInnerText: true });
    expect(leaks).toEqual([]);
  });
}

test("the toolbar works in a temporary draft without browser storage", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Try without signing up" }).click();
  const demo = page.getByRole("region", { name: "Try Editora" });
  const editor = demo.locator(".tiptap-prose");
  await editor.fill("Local edit");
  await editor.press("ControlOrMeta+a");
  await demo.getByRole("button", { name: /^Bold / }).click();
  await expect(editor.locator("strong")).toHaveText("Local edit");
  await expect(demo.getByRole("status")).toContainText(
    "storage is unavailable",
  );
  await demo.getByRole("button", { name: "Route map" }).click();
  await expect(editor).toContainText("Lisbon to Madrid");
  await demo.getByRole("button", { name: "The night train" }).click();
  await expect(editor.locator("strong")).toHaveText("Local edit");
  await demo.getByRole("button", { name: "Reset demo" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveText("Local edit");
});

for (const header of ["DNT", "Sec-GPC"]) {
  test(`homepage respects ${header} without a browser JS preference`, async ({ page }) => {
    await page.setExtraHTTPHeaders({ [header]: "1" });
    const analytics: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/_vercel/insights/") || path === "/api/demo-edit")
        analytics.push(path);
    });
    await page.goto("/");
    await page.locator(".tiptap-prose").fill("Private draft");
    await page.getByRole("button", { name: "Markdown", exact: true }).click();
    await expect(page.getByLabel("Document markdown source")).toHaveValue(/Private draft/);
    expect(analytics).toEqual([]);
  });
}

test("only the public editor is advertised to search and social crawlers", async ({
  page, request,
}) => {
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).toContain("Sitemap: https://editora.sh/sitemap.xml");
  const sitemap = await request.get("/sitemap.xml");
  expect((await sitemap.text()).match(/<loc>.*?<\/loc>/g)).toEqual([
    "<loc>https://editora.sh/</loc>",
  ]);
  await page.goto("/");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://editora.sh/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", "https://editora.sh/brand/social.png");
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  expect(JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? "null")).toMatchObject({
    "@type": "WebApplication", name: "Editora",
  });
  for (const path of ["/sign-in", "/reset-password", "/guest", "/join", "/app"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.headers()["x-robots-tag"], path).toContain("noindex");
  }
});

test("analytics opt-out persists locally across tabs and can be reset", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Analytics settings" }).click();
  await expect(page).toHaveURL(/\/analytics$/);
  const robots = page.locator('meta[name="robots"]');
  await expect(robots).toHaveCount(1);
  await expect(robots).toHaveAttribute("content", "noindex, nofollow");
  await page.getByRole("button", { name: "Turn off analytics" }).click();
  await page.reload();
  await expect(
    page.getByRole("status").filter({ hasText: "Analytics are off" }),
  ).toBeVisible();
  const other = await context.newPage();
  await other.goto("/analytics");
  await other.getByRole("button", { name: "Restore browser defaults" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off analytics" }),
  ).toBeVisible();
  await other.close();
  await page.getByRole("link", { name: "Back to Editora" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(robots).toHaveCount(1);
  await expect(robots).toHaveAttribute("content", "index, follow");
});

test("privacy settings report blocked storage without claiming the preference was saved", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.goto("/analytics");
  await expect(
    page.getByText(/Analytics are off while this browser blocks storage/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Turn off analytics" }),
  ).toHaveCount(0);
});
