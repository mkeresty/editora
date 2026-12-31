/** CLI entry point for `bun run db:migrate`. */
import { runMigrations } from "../src/db/migrate";

try {
  await runMigrations();
  console.log("Migrations applied successfully.");
} catch {
  // Driver errors can include connection strings, queries and parameter data.
  console.error("Migration failed. Check database access and migration state.");
  process.exit(1);
}
