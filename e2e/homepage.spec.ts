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
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in",
    );
    await expect(
      page.getByRole("link", { name: "Start writing" }),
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
