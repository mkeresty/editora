import postgres from "postgres";

import { hostedDatabaseOptions } from "../lib/deploy/preflight";
import { backfillContent } from "./backfill";
import { runMigrations } from "./migrate";

/**
 * An old app writing plaintext must stop before encrypted fields and their
 * lookup columns go live. Reserve that one-time transition for the offline CLI.
 * Subsequent releases authenticate all protected fields without rewriting them.
 */
export async function prepareHostedStorage(url: string) {
  const sql = postgres(url, {
    ...hostedDatabaseOptions(process.env, url),
    prepare: false,
    max: 1,
    onnotice: () => {},
  });
  try {
    const [state] = await sql`
      select to_regclass('"user"') is not null as profiles,
        exists (select 1 from pg_attribute
          where attrelid = to_regclass('"user"') and attname = 'email_lookup'
          and not attisdropped) as upgraded`;
    if (state.profiles && !state.upgraded) {
      const [profile] = await sql`select 1 from "user" limit 1`;
      if (profile) throw new Error("Offline storage upgrade required");
    }
    await runMigrations(url);
    const report = await backfillContent(sql);
    if (report.plaintextFields) throw new Error("Unencrypted content remains");
  } finally {
    await sql.end();
  }
}
