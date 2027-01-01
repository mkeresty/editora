import type { Sql } from "postgres";
import { lookupDigest } from "../src/db/encryption";

function csv(value?: string) {
  return (value ?? "")
    .split(",")
    .map((field) => field.trim())
    .filter(Boolean);
}

// The supplied addresses and identifiers are only used as bound parameters.
// No visitor identifiers or account details leave the database in this report.
export function metricsReport(
  conn: Sql,
  days: number,
  managed: boolean,
  env: Readonly<Record<string, string | undefined>>,
) {
  const emails = csv(env.METRICS_EXCLUDE_EMAILS).map((email) =>
    email.toLowerCase(),
  );
  const ids = csv(env.METRICS_EXCLUDE_IDS);
  const accounts = managed
    ? conn`select id::text as id, "createdAt" as created_at,
        lower(email) = any(${conn.array(emails)}::text[]) as excluded
        from neon_auth."user"`
    : conn`select id, created_at, coalesce(email_lookup = any(${conn.array(
        emails.map((email) => lookupDigest("user.email", email)),
      )}::text[]), false) as excluded from "user"`;
  const profileIdentity = managed ? conn`u.auth_user_id` : conn`u.id`;
  return conn`
    with dates as (
      select (now() at time zone 'UTC')::date - n as day
      from generate_series(0, ${days - 1}::int) n
    ), accounts as (${accounts}), ignored as (
      select u.id from "user" u
      left join accounts a on a.id = ${profileIdentity}
      where a.excluded or u.id = any(${conn.array(ids)}::text[])
        or u.auth_user_id = any(${conn.array(ids)}::text[])
    ), milestones as (
      select case when a.excluded or a.id = any(${conn.array(ids)}::text[]) or u.id in (select id from ignored)
        then 'excluded_signup' else 'signup' end as kind, a.created_at as at
      from accounts a left join "user" u on a.id = ${profileIdentity}
      union all
      select 'document', min(created_at) from document
        where created_by not in (select id from ignored) group by created_by
      union all
      select 'invite', min(created_at) from workspace_invite
        where created_by not in (select id from ignored) group by created_by
      union all
      select 'teammate', min(m.created_at) from workspace_member m
        join workspace w on w.id = m.workspace_id
        where m.user_id <> w.created_by
          and m.user_id not in (select id from ignored)
          and w.created_by not in (select id from ignored)
        group by m.workspace_id
      union all
      select 'github', min(created_at) from folder
        where github_directory is not null and created_by not in (select id from ignored)
        group by created_by
    )
    select dates.day::text as day_utc, coalesce(demo_edits.visits, 0) as edited_demo_visits,
      count(*) filter (where kind = 'signup')::int as signups,
      count(*) filter (where kind = 'excluded_signup')::int as excluded_signups,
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
}
