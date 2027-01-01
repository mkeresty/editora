# Separating beta usage from internal tests

## Before testing the homepage

On every browser profile used for QA, open [Analytics settings](https://editora.sh/analytics) directly and choose **Turn off analytics**. Wait for “Analytics are off in this browser.” Then visit the homepage or demo. Opening the settings page first avoids counting the setup visit. The homepage footer also links to settings.

A single local preference applies across tabs for that origin. It contains no visitor ID and never goes to the server. Clearing site data removes it. **Restore browser defaults** removes just that preference. Do Not Track and Global Privacy Control still apply. If the browser blocks reading local storage, the homepage skips measurement.

Only the production homepage on `https://editora.sh` sends pageviews or demo counts. The client skips WebDriver sessions, preview deployments and alternate hostnames. For manual browser automation that does not expose WebDriver, set the browser preference first or send a `DNT: 1` request header. The demo counter still sends an empty request with no cookies. These safeguards reduce accidental noise. They cannot filter spoofed requests, recover historical test traffic or distinguish people who share a browser.

## Count external signups and activation

Use a trusted checkout configured for the target database. Add only the known internal accounts to the ignored `.env.local` on the reporting machine. Both options accept comma-separated exact values.

```dotenv
METRICS_EXCLUDE_EMAILS=owner@example.com,qa@example.com
METRICS_EXCLUDE_IDS=internal-profile-id
```

Run `bun run metrics 7` to see seven UTC dates, including today. Leave both options unset for unfiltered totals. The report uses read-only queries, prints aggregate counts and does not change stored data. Keep real values out of source control and public client settings.

- `signups` counts remaining identities, including unverified accounts. `excluded_signups` counts matching internal identities. Add them for the raw total.
- Email matching uses the current managed address, ignoring case. Include aliases explicitly. On local PostgreSQL the report uses the encrypted profile lookup index and requires the matching content key for email filtering.
- IDs can be stable application profile IDs or managed sign-in IDs. Prefer stable profile IDs when addresses can change or an old account has been detached. An identity without a profile can still be excluded by its managed ID or email.
- Document, invitation and GitHub folder milestones exclude actions by matching profiles. First teammate counts omit internal workspace owners and internal joining members. All dates depend on retained rows.
- Anonymous demo edits and Vercel traffic cannot be linked to signups. Filtering accounts never changes anonymous counts. An unrecognized test account may still appear in the report.

See [monitoring](MONITORING.md#beta-analytics) for the underlying counters and operational checks.
