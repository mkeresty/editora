import { eq, inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { user, workspaceMember } from "@/db/schema";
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
    expect(await profile.getApplicationUserId(identity(fixture.owner))).toBe(fixture.owner);
    await expect(profile.resolveApplicationProfile(identity(fixture.owner, false)))
      .resolves.toEqual({ ok: false, error: "email_verification_required" });
  });

  it.each(["password", "Google"] as const)(
    "requires both addresses to be verified before sharing a %s-first workspace",
    async (first) => {
      const address = crypto.randomUUID();
      const password = identity(address, false);
      const google = identity(address);
      const [primary, secondary] = first === "password" ? [password, google] : [google, password];
      try {
        const id = await profile.getApplicationUserId(primary);
        await fixture.db.insert(workspaceMember).values({
          workspaceId: fixture.workspaceId,
          userId: id,
          role: "member",
        });
        const documentId = await fixture.newDocument();
        await expect(profile.resolveApplicationProfile(secondary)).resolves.toEqual({
          ok: false,
          error: first === "password" ? "profile_link_conflict" : "email_verification_required",
        });

        const [original] = await fixture.db.select().from(user).where(eq(user.id, id));
        expect(original.authUserId).toBe(primary.id);
        expect(original.emailVerified).toBe(primary.emailVerified);

        const verifiedPassword = { ...password, emailVerified: true };
        expect(await profile.getApplicationUserId(verifiedPassword)).toBe(id);
        const googleId = await profile.getApplicationUserId(google);
        expect(googleId).toBe(id);
        await expect(fixture.docs.getDocumentForUser(googleId, documentId))
          .resolves.toMatchObject({ role: "member" });
        const [linked] = await fixture.db.select().from(user).where(eq(user.id, id));
        expect(linked.authUserId).toBe(primary.id);
        expect(linked.emailVerified).toBe(true);
      } finally {
        await fixture.db.delete(user).where(inArray(user.id, [password.id, google.id]));
      }
    },
  );

  it("keeps the primary identity but denies its old workspace to a new owner of the old address", async () => {
    const address = crypto.randomUUID();
    const primary = identity(address);
    const replacement = identity(address);
    try {
      const id = await profile.getApplicationUserId(primary);
      await fixture.db.insert(workspaceMember).values({
        workspaceId: fixture.workspaceId,
        userId: id,
        role: "member",
      });
      const documentId = await fixture.newDocument();
      expect(await profile.getApplicationUserId({
        ...primary,
        email: crypto.randomUUID() + "@example.com",
      })).toBe(id);

      const result = await profile.resolveApplicationProfile(replacement);
      if (result.ok) {
        expect(result.userId).not.toBe(id);
        await expect(fixture.docs.getDocumentForUser(result.userId, documentId)).resolves.toBeNull();
      } else {
        expect(result.error).toBe("profile_link_conflict");
      }
    } finally {
      await fixture.db.delete(user).where(inArray(user.id, [primary.id, replacement.id]));
    }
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
