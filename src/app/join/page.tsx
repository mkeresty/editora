import { InviteHandoff } from "./invite-handoff";

export default async function PrepareInvitePage({
  searchParams,
}: PageProps<"/join">) {
  const { invalid } = await searchParams;
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <InviteHandoff invalid={invalid !== undefined} />
    </main>
  );
}
