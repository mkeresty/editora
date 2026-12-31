import { redirect } from "next/navigation";

import { VerifyEmail } from "@/features/auth/verify-email";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";

export const metadata = { title: "Confirm your account" };
export const dynamic = "force-dynamic";

export default async function VerifyEmailPage() {
  // A completed verification may be newer than the signed session cache.
  // Resolve against the provider before granting access to an existing profile.
  const { data: session } = await getAuth().getSession({
    query: { disableCookieCache: "true" },
  });
  if (!session?.user) redirect("/sign-in");
  const profile = await resolveApplicationProfile(session.user);
  if (profile.ok && session.user.emailVerified) redirect("/app");

  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-4">
      <VerifyEmail
        email={session.user.email}
        reason={profile.ok ? "email_verification_required" : profile.error}
      />
    </main>
  );
}
