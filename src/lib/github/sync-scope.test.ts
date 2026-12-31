import { afterEach, describe, expect, it, vi } from "vitest";
import { syncAllowed } from "./sync";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/collaboration/github-rooms", () => ({}));
vi.mock("./auth", () => ({}));

afterEach(() => vi.unstubAllEnvs());

describe("GitHub repository rollout", () => {
  it.each([undefined, "", "  ", ",", "team/*", "other/repo,*"])(
    "fails closed for scope %s",
    (scope) => {
      vi.stubEnv("GITHUB_SYNC_REPOSITORIES", scope);
      expect(syncAllowed("team/handbook")).toBe(false);
    },
  );

  it("preserves exact, case-insensitive allowlists", () => {
    vi.stubEnv("GITHUB_SYNC_REPOSITORIES", "Org/One, Team/Handbook ");
    expect(syncAllowed("team/handbook")).toBe(true);
    expect(syncAllowed("org/One")).toBe(true);
    expect(syncAllowed("team/handbook-private")).toBe(false);
  });

  it("enables valid repositories from independent accounts in public mode", () => {
    vi.stubEnv("GITHUB_SYNC_REPOSITORIES", " * ");
    expect(syncAllowed("first-team/handbook")).toBe(true);
    expect(syncAllowed("another-owner/Personal.Notes")).toBe(true);
    for (const invalid of ["", "*", "user/..", "team/*", "owner/name/docs"])
      expect(syncAllowed(invalid)).toBe(false);
  });
});
