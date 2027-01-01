# Production readiness and room alerts

## On-demand probe

Run **Production readiness** from the Actions tab on the deployed branch, or run this command in a clean checkout with Node 22.18 or later. No dependency installation, credentials or authenticated sessions are required.

```sh
node --experimental-strip-types scripts/production-probe.mts
```

The probe checks four fixed HTTPS endpoints in parallel. Redirects fail. It sends no cookies or service secrets.

| Endpoint | Required response |
| --- | --- |
| `https://editora.sh/sign-in` | HTTP 200, HTML sign-in form, password field and HSTS for at least one year |
| `https://editora.sh/api/collab/health` | HTTP 401 for anonymous readers and HSTS for at least one year |
| `https://editora.sh/api/collab/github-sync` | HTTP 403 for an anonymous POST and HSTS for at least one year. No sync run should start. |
| `https://editora-collab.onrender.com/healthz` | HTTP 200, no-store and exactly `{"ok":true}` from the room's authenticated storage check |

The first complete pass exits successfully. A failing group retries after three seconds, then after another eleven seconds to outlast the room's ten-second readiness cache. Each request has a ten-second timeout. Three failing attempts exit with status 1, making the Actions job fail. The output records the attempt and failing checks without response bodies or credentials. A sign-in page check cannot verify email delivery, OAuth, browser interactivity or a durable write.

## Room logs

- `room_started` appears once when the room server starts listening. Correlate repeated starts with deploy history. A matching deployment is expected. Investigate unexpected restarts or crash loops even if probes pass.
- `room_save_failed` reports `denied` for a 401 or 403, `missing-or-stale` for 404 or 409, or `unavailable` for other failures. Each category emits at most once per process per minute. The signal omits exception text, room and account identifiers, drafts and secrets. Event totals undercount failed saves during an outage.
- Investigate `unavailable` immediately. Check database connectivity, the latest migrations and service readiness. Ask affected writers to keep their tabs open until they see a saved acknowledgement. Check role changes and deletion before treating isolated authorization or missing-document events as outages. Repeated conflicts may indicate overlapping room owners.
- Keep process liveness separate from storage readiness. Restarting on a database outage can interrupt retries and lose unsaved room state. Verify a real collaborative write and a cold reopen before clearing a save incident.

## Failed save alerts

Set the optional secret `ROOM_SAVE_ALERT_URL` on the room host to a trusted HTTPS endpoint that accepts JSON with a single `text` field. Never commit the webhook URL. The first unavailable save opens an incident. Failed retries and additional affected rooms share that incident. Recovery requires a successful write from every affected room. The receiver sees no document IDs, bodies or credentials. Expired access and stale revisions stay in the redacted logs.

Delivery runs outside the save path. The sender rejects redirects and retries network errors, 429s and 5xx responses up to three total attempts. Check `save_alert_invalid_destination` and `save_alert_delivery_failed` for configuration or delivery failures. The incident state lasts for one process. A restart or an abandoned room can prevent a recovery notice. Verify storage independently. A separate uptime monitor is still necessary for a dead process.

## Scheduling and delivery

The readiness workflow is manual. Recurring runs and an external alert destination are not enabled by default. A failed job by itself does not establish that an operator receives alerts.

For continuous coverage, use a monitor independent of the application host with a timeout above 44 seconds, and route room log events separately. A five-minute cadence runs 288 probes per day. It can consume hosted runner minutes and keep a sleeping service awake. Scheduled CI can also be delayed. Choose a budget and alert recipient before enabling a schedule. Test delivery and recovery with an isolated staging outage, including a save failure while the public page remains healthy. Record receipt and time to recovery before marking hosted alerting complete.

## Beta analytics

Open **Web Analytics** in the Vercel project for homepage visitors, pageviews and referring domains. Enable Web Analytics and automatic system environment variables on the project before deploying. The client only runs when `NEXT_PUBLIC_VERCEL_ENV=production`. It sends the bare homepage URL, skips referrers containing paths or parameters, and disables automatic navigation tracking. No analytics code runs on a direct visit to a workspace, authentication flow, invitation or guest link. Both homepage metrics respect Do Not Track and Global Privacy Control.

Run the report from a trusted checkout with the target `DATABASE_URL`. It needs read access to the app tables and, on Neon, the managed users table. Do not paste credentials into command history.

```sh
bun run metrics 7
```

The report returns up to 366 UTC days including today, newest first. It prints only daily totals.

- **Edited demo visits** count the first title or body change per homepage visit. A reload starts a new visit. The browser sends an empty same-origin POST without credentials. Only a date and total are stored. Requests are limited to 120 per minute per running instance. Blockers, automation and throttling can affect the count.
- **Signups** count new Neon identities, including unverified accounts. Loopback tests use local profiles.
- **First document**, **first workspace invite link** and **first GitHub folder** count creators reaching each milestone. Imports count. Opening the invite dialog can generate a link before it is sent. **First teammate joined** counts workspaces that gained another member.
- These milestones are computed from retained records. Deletion, invite rotation or disconnecting a folder can revise past totals. [Filter internal traffic and known test accounts](ANALYTICS.md) before interpreting the totals. Daily totals are independent and cannot identify which visitors signed up.
