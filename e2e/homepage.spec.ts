import { expect, test } from "./fixtures";

test("visitors can compare editor and source previews on desktop and mobile", async ({
  page,
}) => {
  for (const [width, theme, size] of [
    [1280, "light", "wide"],
    [390, "dark", "small"],
  ] as const) {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in",
    );
    await expect(
      page.getByRole("link", { name: "Start writing" }),
    ).toHaveAttribute("href", "/sign-up");
    const preview = page.getByRole("figure", { name: "Editora preview" });
    await preview.scrollIntoViewIfNeeded();
    for (const mode of ["write", "source", "write"]) {
      await preview
        .getByRole("button", {
          name: mode === "write" ? "Formatted" : "Markdown",
        })
        .click();
      await expect
        .poll(() =>
          preview.getByRole("img").evaluate((el) => {
            const image = el as HTMLImageElement;
            return image.complete && image.naturalWidth
              ? new URL(image.currentSrc).pathname
              : "";
          }),
        )
        .toBe(`/editor/${mode}-${size}-${theme}.webp`);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});
