import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { user } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

const provider = vi.hoisted(() => ({
  mixedLogin: vi.fn(),
  freshLogin: vi.fn(),
  primaryStillVerified: vi.fn(),
  managedAuth: () => false,
}));
vi.mock("./provider-link", () => provider);

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "multiple methods on a single Neon identity",
  () => {
    const fixture = workspaceFixture();
    let profile: typeof import("./profile");
    beforeAll(async () => {
      profile = await import("./profile");
    });
    beforeEach(() => {
      provider.mixedLogin.mockResolvedValue(undefined);
      provider.freshLogin.mockResolvedValue(true);
      provider.primaryStillVerified.mockResolvedValue(true);
    });

    const mixed = { passwordFirst: true, passwordUpdatedAt: new Date() };
    function account() {
      const id = crypto.randomUUID();
      return {
        id,
        name: "Test owner",
        email: id + "@example.com",
        emailVerified: false,
      };
    }

    it("does not accept a provider-wide verified flag as proof for a preexisting password", async () => {
      const first = account();
      try {
        await profile.getApplicationUserId(first);
        provider.mixedLogin.mockResolvedValue(mixed);
        for (const emailVerified of [true, false]) {
          expect(
            await profile.resolveApplicationProfile({
              ...first,
              emailVerified,
            }),
          ).toEqual({ ok: false, error: "password_proof_required" });
        }
        const [row] = await fixture.db
          .select()
          .from(user)
          .where(eq(user.id, first.id));
        expect(row.emailVerified).toBe(false);
      } finally {
        await fixture.db.delete(user).where(eq(user.id, first.id));
      }
    });

    it.each([true, false])(
      "allows verified sign-ins and denies pre-reset sessions (password first %s)",
      async (passwordFirst) => {
        const first = { ...account(), emailVerified: true };
        try {
          await profile.getApplicationUserId(first);
          provider.mixedLogin.mockResolvedValue({ ...mixed, passwordFirst });
          expect(await profile.getApplicationUserId(first)).toBe(first.id);
          provider.freshLogin.mockResolvedValue(false);
          expect(await profile.resolveApplicationProfile(first)).toEqual({
            ok: false,
            error: "fresh_login_required",
          });
        } finally {
          await fixture.db.delete(user).where(eq(user.id, first.id));
        }
      },
    );

    it("denies another verified identity when the original provider no longer confirms the address", async () => {
      const first = { ...account(), emailVerified: true };
      try {
        await profile.getApplicationUserId(first);
        provider.primaryStillVerified.mockResolvedValue(false);
        expect(
          await profile.resolveApplicationProfile({
            ...first,
            id: crypto.randomUUID(),
          }),
        ).toEqual({ ok: false, error: "profile_link_conflict" });
      } finally {
        await fixture.db.delete(user).where(eq(user.id, first.id));
      }
    });
  },
);
