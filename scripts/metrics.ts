import { metricsReport } from "./metrics-report";
import { conn } from "../src/db";
import { managedAuth } from "../src/lib/auth/provider-link";

const days = Number(process.argv[2] ?? 7);
if (!Number.isInteger(days) || days < 1 || days > 366) {
  console.error("Pass a whole number of days from 1 to 366.");
  process.exit(1);
}

// First retained action per creator, across all workspaces. Compute the first
// action before filtering by day so returning writers do not look like new ones.
try {
  const rows = await metricsReport(conn, days, managedAuth(), process.env);
  console.log(JSON.stringify(rows, null, 2));
} catch {
  console.error("Metrics unavailable. Check database access and migrations.");
  process.exitCode = 1;
} finally {
  await conn.end();
}
