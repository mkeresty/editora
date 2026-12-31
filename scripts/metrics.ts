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
  const accounts = managedAuth()
    ? conn`select "createdAt" as created_at from neon_auth."user"`
    : conn`select created_at from "user"`;
  const rows = await conn`
    with dates as (
      select (now() at time zone 'UTC')::date - n as day
      from generate_series(0, ${days - 1}::int) n
    ), milestones as (
      select 'signup' as kind, created_at as at from (${accounts}) accounts
      union all
      select 'document', min(created_at) from document group by created_by
      union all
      select 'invite', min(created_at) from workspace_invite group by created_by
      union all
      select 'teammate', min(m.created_at) from workspace_member m
        join workspace w on w.id = m.workspace_id
        where m.user_id <> w.created_by group by m.workspace_id
      union all
      select 'github', min(created_at) from folder
        where github_directory is not null group by created_by
    )
    select dates.day::text as day_utc, coalesce(demo_edits.visits, 0) as edited_demo_visits,
      count(*) filter (where kind = 'signup')::int as signups,
      count(*) filter (where kind = 'document')::int as first_document,
      count(*) filter (where kind = 'invite')::int as first_workspace_invite_link,
      count(*) filter (where kind = 'teammate')::int as first_teammate_joined,
      count(*) filter (where kind = 'github')::int as first_github_folder
    from dates
    left join demo_edits using (day)
    left join milestones on (milestones.at at time zone 'UTC')::date = dates.day
    group by dates.day, demo_edits.visits
    order by dates.day desc
  `;
  console.log(JSON.stringify(rows, null, 2));
} catch {
  console.error("Metrics unavailable. Check database access and migrations.");
  process.exitCode = 1;
} finally {
  await conn.end();
}
