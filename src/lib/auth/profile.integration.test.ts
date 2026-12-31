import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { user } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("Neon profile linking in PostgreSQL", () => {
  const fixture = workspaceFixture();
  let profile: typeof import("./profile");

  beforeAll(async () => {
    profile = await import("./profile");
  });

  function identity(profileId: string, verified = true) {
    return {
      id: crypto.randomUUID(),
      name: "Neon user",
      email: profileId + "@example.com",
      emailVerified: verified,
    };
  }

  it("denies unverified claims, then links the verified account to its original memberships", async () => {
    const account = identity(fixture.owner, false);
    await expect(profile.getApplicationUserId(account)).rejects.toBeInstanceOf(
      profile.LegacyEmailVerificationRequired,
    );
    const [original] = await fixture.db.select().from(user).where(eq(user.id, fixture.owner));
    expect(original.authUserId).toBeNull();
    const linkedId = await profile.getApplicationUserId({ ...account, emailVerified: true });
    expect(linkedId).toBe(fixture.owner);
    expect(
      await fixture.docs.getDocumentForUser(linkedId, await fixture.newDocument()),
    ).toMatchObject({ role: "owner" });
    expect(
      await profile.getApplicationUserId({ ...account, email: "changed@example.com" }),
    ).toBe(fixture.owner);
    expect(await profile.getApplicationUserId(identity(fixture.owner))).toBe(fixture.owner);
    await expect(profile.getApplicationUserId(identity(fixture.owner, false))).rejects.toThrow(
      /already linked/i,
    );
  });

  it("allows concurrent requests by one identity and rejects competing claims", async () => {
    const account = identity(fixture.viewer);
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => profile.getApplicationUserId(account)),
    );
    expect(new Set(claims)).toEqual(new Set([fixture.viewer]));

    const identities = [identity(fixture.editor), identity(fixture.editor)];
    const races = await Promise.allSettled(identities.map(profile.getApplicationUserId));
    const [saved] = await fixture.db.select().from(user).where(eq(user.id, fixture.editor));
    expect(identities.map((identity) => identity.id)).toContain(saved.authUserId);
    expect(races[identities.findIndex((identity) => identity.id === saved.authUserId)])
      .toEqual({ status: "fulfilled", value: fixture.editor });
    for (const result of races) {
      if (result.status === "fulfilled") expect(result.value).toBe(fixture.editor);
    }
  });

  it("still provisions unverified new users without inheriting any legacy membership", async () => {
    const account = identity(crypto.randomUUID(), false);
    try {
      const ids = await Promise.all(
        Array.from({ length: 4 }, () => profile.getApplicationUserId(account)),
      );
      expect(new Set(ids)).toEqual(new Set([account.id]));
      expect(
        await fixture.docs.getDocumentForUser(account.id, await fixture.newDocument()),
      ).toBeNull();
    } finally {
      await fixture.db.delete(user).where(eq(user.id, account.id));
    }
  });
});
