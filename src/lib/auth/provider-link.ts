import { conn } from "@/db";

// The loopback test service has no managed Neon tables. Never fall back to
// fixture behavior on a hosted database or if a production query fails.
export function managedAuth() {
  const host = new URL(process.env.DATABASE_URL!).hostname;
  return !["127.0.0.1", "localhost", "[::1]"].includes(host);
}

export async function primaryStillVerified(id: string, email: string) {
  if (!managedAuth()) return true;
  const [row] = await conn`
    select 1 from neon_auth."user"
    where id = ${id}::uuid and email = ${email} and "emailVerified" is true
  `;
  return Boolean(row);
}

export type MixedLogin = {
  passwordFirst: boolean;
  passwordUpdatedAt: number;
};

// Neon can attach OAuth to an existing credential under the same user ID.
// Consult only provider metadata, never provider tokens or password hashes.
export async function mixedLogin(id: string): Promise<MixedLogin | undefined> {
  if (!managedAuth()) return;
  const [row] = await conn<MixedLogin[]>`
    select c."createdAt" <= min(s."createdAt") as "passwordFirst",
           (extract(epoch from c."updatedAt") * 1000)::double precision as "passwordUpdatedAt"
    from neon_auth.account c
    join neon_auth.account s on s."userId" = c."userId"
      and s."providerId" <> 'credential'
    where c."userId" = ${id}::uuid and c."providerId" = 'credential'
    group by c.id, c."createdAt", c."updatedAt"
  `;
  return row;
}

export async function freshLogin(id: string, updatedAt: number) {
  const { getAuth } = await import("./server");
  const { data } = await getAuth().getSession({
    query: { disableCookieCache: "true" },
  });
  return (
    data?.user.id === id &&
    data.user.emailVerified === true &&
    new Date(data.session.createdAt).getTime() >= updatedAt
  );
}
