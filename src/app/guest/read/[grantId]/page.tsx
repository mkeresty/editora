import { GuestReader } from "@/features/guests/reader";
export default async function Reader({
  params,
}: PageProps<"/guest/read/[grantId]">) {
  return <GuestReader grantId={(await params).grantId} />;
}
