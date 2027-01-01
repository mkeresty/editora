import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { lookupDigest } from "@/db/encryption";
import { metricsReport } from "../../../scripts/metrics-report";

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)(
  "filters internal accounts and their milestones without linking anonymous demo visits",
  async () => {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url!).hostname))
      throw Error("Metrics tests require loopback PostgreSQL");
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    // Temp tables keep this aggregate assertion independent of parallel workers.
    const sql = postgres(url!, { max: 1, prepare: false });
    try {
      await sql`create temp table "user" (id text primary key, auth_user_id text, email_lookup text, created_at timestamptz default now())`;
      await sql`create temp table document (created_by text, created_at timestamptz default now())`;
      await sql`create temp table workspace_invite (like document including defaults)`;
      await sql`create temp table folder (like document including defaults, github_directory text)`;
      await sql`create temp table workspace (id text, created_by text)`;
      await sql`create temp table workspace_member (user_id text, workspace_id text, created_at timestamptz default now())`;
      await sql`create temp table demo_edits(day date, visits int)`;
      await sql`insert into "user" (id, auth_user_id, email_lookup) values
      ('owner','managed-id', ${lookupDigest("user.email", "owner@example.com")}),
      ('bot',null,null), ('writer',null,null), ('peer',null,null)`;
      await sql`insert into document (created_by) values ('owner'), ('bot'), ('writer'), ('writer')`;
      await sql`insert into workspace_invite (created_by) values ('owner'), ('writer')`;
      await sql`insert into folder (created_by,github_directory) values ('bot','github'), ('writer','github')`;
      await sql`insert into workspace values ('one','owner'), ('two','writer'), ('three','peer')`;
      await sql`insert into workspace_member (user_id, workspace_id) values
      ('writer','one'), ('bot','two'), ('writer','three')`;
      await sql`insert into demo_edits values ((now() at time zone 'UTC')::date,5)`;
      const [raw] = await metricsReport(sql, 1, false, {});
      expect(raw).toMatchObject({
        signups: 4,
        excluded_signups: 0,
        first_document: 3,
        first_teammate_joined: 3,
      });
      for (const filters of [
        {
          METRICS_EXCLUDE_EMAILS: " Owner@Example.com, ",
          METRICS_EXCLUDE_IDS: "bot",
        },
        { METRICS_EXCLUDE_IDS: "bot, managed-id" },
      ]) {
        const [filtered] = await metricsReport(sql, 1, false, filters);
        expect(filtered).toMatchObject({
          signups: 2,
          excluded_signups: 2,
          first_document: 1,
          first_teammate_joined: 1,
          first_workspace_invite_link: 1,
          first_github_folder: 1,
          edited_demo_visits: 5,
        });
      }
    } finally {
      await sql.end();
      vi.unstubAllEnvs();
    }
  },
);
