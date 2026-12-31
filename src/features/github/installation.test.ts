import { expect, it } from "vitest";
import { githubInstallationUrl } from "./installation";

it("builds an installation picker on GitHub with only the public app slug", () => {
  expect(githubInstallationUrl("editora-reader-2")).toBe(
    "https://github.com/apps/editora-reader-2/installations/new",
  );
});

it.each([
  undefined,
  "",
  "https://example.org",
  "../settings",
  "app%2Fsettings",
  "app?state=other",
  "app#fragment",
  "app\n",
  "reader app",
])("hides invalid GitHub installation links for %j", (slug) => {
  expect(githubInstallationUrl(slug)).toBeNull();
});
