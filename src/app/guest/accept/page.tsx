import { cookies } from "next/headers";
import { Button } from "@/components/ui/button";
import { acceptGuestAction } from "@/features/guests/actions";
import {
  GUEST_COOKIE,
  readPendingInvite,
} from "@/lib/workspaces/pending-invite";

export default async function AcceptGuest() {
  const invite = readPendingInvite(
    (await cookies()).get(GUEST_COOKIE)?.value,
    true,
  );
  return (
    <main className="m-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
      <h1 className="font-heading text-xl font-semibold">
        {invite ? "Document invitation" : "Invitation unavailable"}
      </h1>
      {invite ? (
        <form
          className="flex flex-col gap-4"
          action={acceptGuestAction.bind(null, invite.id)}
        >
          <p className="text-sm text-muted-foreground">
            Accept to read one document with this account. The owner will see
            your name and email. Workspace files and discussions stay private.
          </p>
          <Button type="submit">Accept and read</Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          This link may have expired or already been used. Workspace members
          should use their workspace link.
        </p>
      )}
    </main>
  );
}
