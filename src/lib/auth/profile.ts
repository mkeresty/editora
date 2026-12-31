import { and, eq, isNull } from "drizzle-orm";

import { lookupDigest } from "@/db/encryption";
import { conn, db } from "@/db";
import { user } from "@/db/schema";

import {
  freshLogin,
  managedAuth,
  mixedLogin,
  primaryStillVerified,
} from "./provider-link";

type NeonAuthUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
};

class ProfileLinkConflict extends Error {}
class PasswordProofRequired extends Error {}
class FreshLoginRequired extends Error {}

export class LegacyEmailVerificationRequired extends Error {
  constructor() {
    super("Verify your email before accessing an existing workspace.");
  }
}

/**
 * Maps Neon Auth's managed identity to the app's durable profile id.
 *
 * Only a verified Neon email can claim an unlinked Better Auth profile.
 * Once linked, the stable identity determines access even after an email
 * change. New accounts use their Neon identity ID as the profile ID.
 */
export async function getApplicationUserId(
  authUser: NeonAuthUser,
): Promise<string> {
  return resolveIdentity(authUser, false);
}

async function resolveIdentity(
  authUser: NeonAuthUser,
  resetVerified: boolean,
): Promise<string> {
  const [[linkedUser], mixed] = await Promise.all([
    db
      .select({ id: user.id, email: user.email, verified: user.emailVerified })
      .from(user)
      .where(eq(user.authUserId, authUser.id))
      .limit(1),
    mixedLogin(authUser.id),
  ]);
  const sameAddress = linkedUser?.email === authUser.email;
  const verified = authUser.emailVerified === true;
  if (mixed && !resetVerified) {
    // An OAuth callback may verify the provider's shared user record without
    // proving who chose an earlier password. Never promote it on that signal.
    if (mixed.passwordFirst && !(sameAddress && linkedUser?.verified))
      throw new PasswordProofRequired();
    if (!verified) throw new LegacyEmailVerificationRequired();
    if (!(await freshLogin(authUser.id, mixed.passwordUpdatedAt)))
      throw new FreshLoginRequired();
  }

  if (linkedUser) {
    // A changed address keeps the stable account but retires the old
    // address as evidence for another identity.
    const confirmed = sameAddress && verified;
    if (linkedUser.verified !== confirmed && (!sameAddress || verified)) {
      await db
        .update(user)
        .set({ emailVerified: confirmed, updatedAt: new Date() })
        .where(
          and(
            eq(user.id, linkedUser.id),
            eq(user.authUserId, authUser.id),
            eq(user.emailLookup, lookupDigest("user.email", linkedUser.email)),
          ),
        );
    }
    return linkedUser.id;
  }

  const emailLookup = lookupDigest("user.email", authUser.email);
  const [emailMatch] = await db
    .select({
      id: user.id,
      authUserId: user.authUserId,
      email: user.email,
      verified: user.emailVerified,
    })
    .from(user)
    .where(eq(user.emailLookup, emailLookup))
    .limit(1);

  if (emailMatch) {
    if (emailMatch.email !== authUser.email) throw new ProfileLinkConflict();
    if (emailMatch.authUserId === authUser.id) return emailMatch.id;
    if (emailMatch.authUserId !== null) {
      if (
        !emailMatch.verified ||
        !(await primaryStillVerified(emailMatch.authUserId, authUser.email))
      ) {
        throw new ProfileLinkConflict(
          "Verify the primary sign-in before linking another account.",
        );
      }
      if (!verified) throw new LegacyEmailVerificationRequired();
      return emailMatch.id;
    }
    if (authUser.emailVerified !== true)
      throw new LegacyEmailVerificationRequired();

    // Concurrent requests can both observe an unclaimed profile. A claim is
    // successful only if this update wins or the same identity already won.
    const [claimed] = await db
      .update(user)
      .set({
        authUserId: authUser.id,
        emailVerified: true,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(user.id, emailMatch.id),
          eq(user.emailLookup, emailLookup),
          isNull(user.authUserId),
        ),
      )
      .returning({ id: user.id });
    if (claimed) return claimed.id;
    const [winner] = await db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, emailMatch.id), eq(user.authUserId, authUser.id)))
      .limit(1);
    if (winner) return winner.id;
    throw new ProfileLinkConflict(
      "Could not link this profile to the signed-in account.",
    );
  }

  const [createdUser] = await db
    .insert(user)
    .values({
      id: authUser.id,
      authUserId: authUser.id,
      name: authUser.name,
      email: authUser.email,
      emailVerified: authUser.emailVerified,
      image: authUser.image ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: user.id });
  if (createdUser) return createdUser.id;

  // A concurrent request created the profile. Resolve it rather than creating
  // another local profile or workspace.
  const [racedUser] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.authUserId, authUser.id))
    .limit(1);
  if (racedUser) return racedUser.id;

  throw new Error(
    "Could not provision an application profile for this account.",
  );
}

/** Translate only expected account states. Infrastructure errors must surface. */
export async function resolveApplicationProfile(authUser: NeonAuthUser) {
  try {
    return { ok: true, userId: await getApplicationUserId(authUser) } as const;
  } catch (error) {
    if (error instanceof LegacyEmailVerificationRequired) {
      return { ok: false, error: "email_verification_required" } as const;
    }
    if (error instanceof PasswordProofRequired)
      return { ok: false, error: "password_proof_required" } as const;
    if (error instanceof FreshLoginRequired)
      return { ok: false, error: "fresh_login_required" } as const;
    if (error instanceof ProfileLinkConflict) {
      return { ok: false, error: "profile_link_conflict" } as const;
    }
    throw error;
  }
}

// Called only after Neon has accepted a password-reset OTP for this address.
// The new credential replaces any password chosen before mailbox ownership
// was established. Subsequent requests must have a post-reset session.
export async function confirmPasswordReset(email: string) {
  if (!managedAuth()) return;
  const [account] = await conn<NeonAuthUser[]>`
    select id, name, email, "emailVerified" from neon_auth."user"
    where email = ${email} and "emailVerified" is true
  `;
  if (!account || !(await mixedLogin(account.id))?.passwordFirst) return;
  await resolveIdentity(account, true);
}
