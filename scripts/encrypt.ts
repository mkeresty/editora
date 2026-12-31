/** Run after schema migrations, with the app and collaboration server offline. */
import postgres from "postgres";

import { BackfillError, backfillContent } from "../src/db/backfill";
import { hostedDatabaseOptions } from "../src/lib/deploy/preflight";

const usage = "Usage: bun run db:encrypt [--rotate] [--apply]";
const flags = process.argv.slice(2);
const apply = flags.includes("--apply");
const rotate = flags.includes("--rotate");

async function run() {
  if (flags.some((flag) => flag !== "--apply" && flag !== "--rotate")) {
    throw new BackfillError(usage);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new BackfillError("DATABASE_URL is required.");
  const oldKey = rotate ? process.env.OLD_CONTENT_ENCRYPTION_KEY : undefined;
  if (rotate && !oldKey) {
    throw new BackfillError("--rotate requires OLD_CONTENT_ENCRYPTION_KEY.");
  }
  const sql = postgres(url, {
    ...hostedDatabaseOptions(process.env),
    prepare: false,
    max: 1,
    onnotice: () => {},
  });
  try {
    const report = await backfillContent(sql, { apply, oldKey });
    console.log(
      apply
        ? "Encryption transaction committed."
        : "Dry run complete. No changes made.",
    );
    console.log(JSON.stringify(report));
    if (!apply && (report.plaintextFields || report.rotationFields)) {
      console.log(
        "Stop all writers and run again with --apply to update the listed fields.",
      );
    }
  } finally {
    await sql.end();
  }
}

try {
  await run();
} catch (error) {
  console.error(
    error instanceof BackfillError
      ? error.message
      : "Encryption failed. Check the database connection, schema, and locks.",
  );
  process.exitCode = 1;
}
