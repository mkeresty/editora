"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/server";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { acceptGuest, manageGuests } from "@/lib/guests/server";
import {
  GUEST_COOKIE,
  invitationToken,
  pendingInviteCookie,
  readPendingInvite,
} from "@/lib/workspaces/pending-invite";

async function currentProfile() {
  const { data } = await getAuth().getSession();
  if (!data?.user) return null;
  const profile = await resolveApplicationProfile(data.user);
  return profile.ok ? profile.userId : null;
}

export async function manageGuestsAction(
  documentId: string,
  operation: Parameters<typeof manageGuests>[2],
) {
  const id = await currentProfile();
  return id ? manageGuests(id, documentId, operation) : null;
}

export async function prepareGuestAction(secret: string) {
  const token = invitationToken(secret);

  (await cookies()).set(pendingInviteCookie(token, true));
}

export async function acceptGuestAction(id: string) {
  const store = await cookies();
  const pending = readPendingInvite(store.get(GUEST_COOKIE)?.value, true);
  if (!pending || pending.id !== id) redirect("/guest/accept");
  const userId = await currentProfile();
  if (!userId) redirect("/sign-in?next=%2Fguest%2Faccept");
  const grant = await acceptGuest(userId, pending.token);
  store.set(pendingInviteCookie(null, true));
  if (!grant) redirect("/guest/accept");
  redirect("/guest/read/" + grant);
}
