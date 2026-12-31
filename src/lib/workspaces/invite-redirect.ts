import { NextResponse } from "next/server";
import { getAuthPageHref } from "@/lib/auth/redirects";
import { getAuth } from "@/lib/auth/server";
import { pendingInviteCookie } from "./pending-invite";

/** Carry only a fixed, credential-free return path through sign-in or OAuth. */
export async function prepareInvitation(token: string | null) {
  let destination = "/join?invalid=1";
  if (token) {
    const { data: session } = await getAuth().getSession();
    destination = session?.user
      ? "/app/join"
      : getAuthPageHref("/sign-in", "/app/join");
  }
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: destination,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  response.cookies.set(pendingInviteCookie(token));
  return response;
}
