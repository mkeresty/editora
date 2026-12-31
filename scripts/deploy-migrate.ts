/**
 * Release step for hosted builds: apply pending migrations before Vercel
 * shifts traffic to the new deployment.
 *
 * Whether it runs at all is decided by `migrationPlan` — see that module for
 * why previews are opt-in.
 */
import { prepareHostedStorage } from "../src/db/release";
import { migrationPlan } from "../src/lib/deploy/migrations";
import { deploymentErrors } from "../src/lib/deploy/preflight";

const problems = deploymentErrors(process.env);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const plan = migrationPlan({
  vercelEnv: process.env.VERCEL_ENV,
  databaseUrl: process.env.DATABASE_URL,
  allowPreview: process.env.RUN_MIGRATIONS_ON_PREVIEW,
});

if (!plan.run) {
  console.log(`Skipping migrations: ${plan.reason}.`);
  process.exit(0);
}

console.log(`Applying migrations: ${plan.reason}.`);
try {
  if (!process.env.DATABASE_URL) throw new Error("Missing database");
  await prepareHostedStorage(process.env.DATABASE_URL);
  console.log("Migrations applied and encrypted storage verified.");
} catch {
  // Fail the build rather than serving code against an unmigrated schema.
  console.error(
    "Storage verification failed. Check connectivity, migrations and the offline encryption steps in DEPLOYMENT.md.",
  );
  process.exit(1);
}
