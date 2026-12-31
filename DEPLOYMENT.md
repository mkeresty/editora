# Deployment and recovery

The launch requires a Next.js app, Neon Auth, PostgreSQL and one long-running Hocuspocus service. Use one room authority per document. A serverless app alone cannot pass the multiplayer gate. The [launch ledger](LAUNCH.md) records production verification and open checks. Neon Auth cookies are host-only. Register the exact application origin for OAuth.

## Configuration

| Setting | Location | Requirement |
| --- | --- | --- |
| `DATABASE_URL` | App and maintenance commands | PostgreSQL URL with `sslmode=require`, `verify-ca` or `verify-full`. Remote connections force certificate verification. Use a separate database per environment on the same Neon branch as its Auth service. Grant access to the [provider metadata](DEVELOPMENT.md#authentication-and-data) needed to check identity links. |
| `CONTENT_ENCRYPTION_KEY` | App and maintenance commands | Generate 32 random bytes using `openssl rand -base64 32`. Store in a secrets manager. Keep a separately protected recovery copy. |
| `NEON_AUTH_BASE_URL` | App | Branch-specific HTTPS Auth endpoint. Allow the exact application origin in Neon. |
| `NEON_AUTH_COOKIE_SECRET` | App | Independent random signing secret of at least 32 printable characters. |
| `NEXT_PUBLIC_COLLAB_HOST` | App build | Hostname with optional port or an HTTPS origin without a path. The browser uses WSS on hosted domains. Rebuild when this changes. |
| `COLLAB_API_SECRET` | App and room service | A third independently generated secret. Use identical values for this pair of services only. |
| `APP_URL` | Room service | Exact HTTPS origin of this app. Redirects are refused. |
| `PORT` | Room service | Service listen port. Local default is 1999. |
| `RUN_MIGRATIONS_ON_PREVIEW` | Isolated preview only | Set to `1` only with an independent database, key and auth branch. |

Terminate HTTPS and WSS at the trusted hosting boundary and require TLS on remote upstreams. Redirect HTTP to HTTPS at the edge before accepting application traffic. The app sets a one-year HSTS policy for its own host. Remote authentication endpoints must use verified HTTPS at runtime, including outside Vercel. Restrict database access, enable encrypted volumes, backups and logs, and set retention and recovery controls with the host. The app enforces field encryption independently of the storage provider. Keep real customer data and deployment secrets out of untrusted preview builds.

## Offline encryption upgrade

**Keep both app and room writers offline throughout the conversion.** Previous app versions can issue plaintext writes and grant viewer accounts write access. Previous room servers do not enforce the new ticket format. Avoid overlapping generations even for a short rolling deployment.

1. Rehearse on an isolated restored backup. Verify that the encrypted database backup and its separate key recovery procedure work. Inspect any old documents whose Yjs snapshot differs from saved Markdown. A live room resumes an existing Yjs snapshot preferentially. Preserve both inputs before resolving a discrepancy.
2. Drain active rooms after confirming durable saves. Block web traffic and stop the old services. Verify the target database and the three independent secrets before proceeding.
3. From the release checkout run `bun install --frozen-lockfile` and `bun run db:migrate`. Migration 0006 replaces plaintext document defaults with application defaults and adds keyed lookup columns. Migration 0007 adds repository source metadata. Migration 0008 adds encrypted copyediting proposals and review status. Migrations 0009 through 0011 add guest links, GitHub directories and folder sync.
4. Run `bun run db:encrypt`. This is a read-only scan. Investigate duplicate lookup errors and authentication failures before applying changes. A field starting with a reserved version prefix such as `ed1:` is treated as encrypted. Reconcile ambiguous legacy values offline from a trusted backup.
5. Run `bun run db:encrypt --apply`. It locks the affected tables, works in batches of 64 and commits one transaction. A failed conversion rolls back. A second dry run must report zero plaintext and zero rotation fields. Existing ciphertext must authenticate. Allow capacity for the full transaction and PostgreSQL write-ahead logs.
6. Start the matched app and room service with the new credentials, complete the checks below and then open traffic. Rotate outstanding legacy invitation URLs. Their first request can still appear in old HTTP logs. New invitations exchange the fragment through a POST and use a 15-minute sealed confirmation cookie.

A new empty database can use the hosted migration step directly. A populated old database requires the offline steps above. `bun run vercel-build` validates production settings, checks for an unconverted legacy schema, applies migrations and runs a read-only authentication scan before building. It refuses to promote plaintext or inaccessible records. The scan cost grows with stored data. A normal `bun run build` does not migrate a database.

## Security boundary

AES-256-GCM protects hosted titles, Markdown, Yjs updates, versions, discussion text, proposals and positions, workspace and collection names, local profile fields, invite tokens, selected legacy auth secrets and GitHub source metadata. Each value uses a random nonce and authenticated column context. Exact email, slug, invite and repository source lookups use keyed digests. IDs, relationships, roles, version numbers, workflow status, timestamps and approximate value lengths remain visible. Neon Auth manages its own identity store.

The server holds the content key. Authorized reads, in-memory search and real-time rooms process plaintext. Room service credentials allow sensitive operations. Keep the content key off the room host, GitHub, clients and logs. A downloaded file or explicitly published GitHub copy may contain normal Markdown. Protect provider backups, old plaintext snapshots, replication logs and any copies exported before conversion through their own lifecycle controls.

## Releases and monitoring

- Build the app with `bun run vercel-build` on Vercel. For the room host install from the same frozen lockfile including `tsx`, then start `bun run collab` under Node 22 or newer. Route each room to a single process. Avoid multiple independent replicas behind a round-robin balancer.
- Monitor `GET /healthz` on the room origin. It checks the app’s authenticated storage endpoint, schema and key configuration, caches probes for ten seconds and returns HTTP 503 on dependency failure. The root path checks process liveness only. Keep liveness separate from readiness to avoid restarting a room during a storage outage.
- Configure alerts on sustained readiness failures, unexpected restarts, storage errors, HTTP 403/409 from save callbacks and repeated reconnections. Redact request bodies, query strings, bearer credentials and cookies in host logging. Never record OAuth codes, invitation tokens, document contents or raw database exceptions.
- Run the [verification suite](DEVELOPMENT.md#verification) in CI. On staging verify Google/GitHub login, email verification, secure cookies, a shared deep link, two simultaneous writers, a read-only viewer, membership removal, temporary disconnect, save failure, process restart, search, mentions and restore. Confirm that cold reloads reflect the last durable state. Open room grants expire within two minutes. Check access again after renewal.
- Keep tabs open during unsaved outages. Retries run in memory. After **Draft on device** appears, reopen the same document in the same browser and account within seven days. If local storage is intact and edit access remains, choose **Review local draft** to copy the Markdown, restore a separate document up to 512 KiB or discard the draft. Losing both browser and room processes before a durable acknowledgement can discard pending work.

### Repository rename

The source repository is [mkeresty/editora](https://github.com/mkeresty/editora). Check `git remote -v` in existing checkouts and update the origin if it still uses the old name. For HTTPS, run `git remote set-url origin https://github.com/mkeresty/editora.git`. For SSH, use `git@github.com:mkeresty/editora.git`. Verify the Vercel Git connection, the collaboration deployment source and the next commit’s checks. Review any repository-name allowlists such as `GITHUB_SYNC_REPOSITORIES` that include the renamed repository.

## Key rotation and rollback

Drain and stop all writers. Back up the database and current key. In an isolated maintenance environment, set `OLD_CONTENT_ENCRYPTION_KEY` to the old key and `CONTENT_ENCRYPTION_KEY` to a new independent value. Run `bun run db:encrypt --rotate`, review the counts, run `bun run db:encrypt --rotate --apply` and repeat a dry run with only the new key. Deploy the new key to the app and remove the old key from runtime settings. Outstanding sealed OAuth and invitation handoffs must be restarted. Retain recovery keys for their corresponding backups.

Roll back only to a compatible encrypted app and room pair with the matching key. For a pre-upgrade recovery, keep traffic closed and restore the secured backup in isolation. Reconcile later changes before reopening. Losing the only content key makes those records unrecoverable.

## Optional GitHub App

Migration 0010 adds a nullable encrypted directory mapping to collections. Each owner-approved connection identifies one repository ID, branch and directory. It contains no credentials. Access to listings requires a current reader session. Tree responses must be complete, under the response size limit and include fewer than 500 eligible Markdown files. Owners may import up to ten paths per batch. All selected files must still match the listed commit. Existing linked notes retain their local edits and location. Only owners can authorize publishing. In an automatically synced folder, every workspace editor can contribute to commits through the authorizing owner’s grant. Folder connections do not limit the GitHub App installation permissions. Continue restricting each installation to approved repositories.


Register a GitHub App with read access to repository contents and metadata. Enable the [user authorization flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) and install it only on intended repositories. Set `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_CALLBACK_URL` on the app. Use the exact canonical `https://<host>/api/github/callback`. Without these settings the workspace menu omits GitHub import.

An owner authorizes a single workspace. The server uses a short-lived, sealed, session-bound cookie and verifies [installation access](https://docs.github.com/en/rest/apps/installations) before reading a regular Markdown blob at an exact commit. The hosted copy is shared with the whole workspace, even with members who lack GitHub access. The source mapping is encrypted. Repeating an import compares the saved draft and current GitHub content without replacing either. Use `GITHUB_WORKSPACE_IDS` to restrict access to a comma-separated list of workspace IDs. Omission permits every owner and an empty value disables access.

For publishing, register a second GitHub App with repository contents write access, restricted to explicitly selected repositories. Use the same callback and distinct `GITHUB_PUBLISH_CLIENT_ID` and `GITHUB_PUBLISH_CLIENT_SECRET`. The owner connects the publisher separately for up to ten minutes. They can compare a linked file and approve a saved diff or choose **Publish new file** to preview and commit an unlinked note. Both Apps must have access to the selected repository. First publication requires an existing branch and an unused repository-relative Markdown path. Missing subfolders are allowed. A successful commit records the encrypted link for future comparisons. A linked note cannot be redirected to another path from this form. Each review expires after five minutes and binds the account, workspace, document, saved content, publisher token, file and commit. Publication creates a single direct commit on the selected branch. The branch head must still match and the saved draft is locked during the mutation. No pull request is opened. After a timeout, check the remote commit history before attempting another comparison. End the browser GitHub session after testing. Removing the installation at GitHub revokes its repository access.

### Automatic folder sync

Apply migration 0011 and deploy the web and room services together. For a self-service rollout, make both GitHub Apps [publicly installable](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/making-a-github-app-public-or-private) and set `GITHUB_APP_SLUG` and `GITHUB_PUBLISH_SLUG` to the reader and publisher slugs. Check each installation link signed out and verify the displayed app owner and permissions before enabling access. The install links send no workspace identifier.

Set both `GITHUB_WORKSPACE_IDS` and `GITHUB_SYNC_REPOSITORIES` to a standalone `*` to offer self-service access. This changes product availability only. Each owner must still authorize GitHub, select repositories and consent separately to persistent writes for each folder. For a limited rollout, use comma-separated workspace UUIDs and owner/repository names respectively. Empty or missing repository scope disables automatic sync. Empty workspace scope disables both integrations. To roll back, restore the restricted scopes and redeploy. Existing grants outside scope stop running but remain encrypted until stopped or disconnected. Revoke access at GitHub for immediate provider-side removal.

The publisher must allow direct writes on the selected branch. Starting sync requires a separate owner OAuth flow. The encrypted folder record holds the grant, lease, known paths, pending publications and room refresh queue. Stop or disconnect to erase it.

The running room server calls `POST /api/collab/github-sync` using the existing collaboration secret three seconds after startup and 30 seconds after each completed poll. A pass considers up to 96 folders in workspace rotation, runs up to three independent workspaces concurrently and stops dispatching new folders after 35 seconds. Large backlogs can take multiple passes. The web service calls `POST /github-refresh` on the room service after inbound commits. Both routes require the shared secret and hosted HTTPS. Keep the room host awake for continuous unattended sync. A sleeping service resumes polling after wake. Watch for `github_sync_poll_failed` and `github_sync_folder_failed`, and check last run, errors and conflicts in the folder UI. Retry a failed grant by stopping and authorizing again. A repository removed from the allowlist cannot sync.

## Optional copyediting adapter

Leave these values unset to disable new requests. Only the built-in deterministic rules are approved for the Editora pilot. Never configure an AI proofreading service.

- Set `SUGGESTION_URL` to the app’s own HTTPS `/api/copyedit` endpoint without credentials, query or fragment. Redirects are refused. Use a separate random `SUGGESTION_TOKEN` generated with `openssl rand -hex 32`.
- Set `SUGGESTION_WORKSPACE_IDS` to a comma-separated list of approved workspace UUIDs. There is no wildcard. Only owners in those workspaces may request a suggestion. Store these settings on the app only.
- The adapter accepts an authenticated JSON POST with `Authorization: Bearer <token>` and exactly `{"task":"copyedit","text":"Selected passage"}`. Return HTTP 200 and `Content-Type: application/json` with exactly `{"replacement":"Revised passage"}`. Treat input as untrusted data. Do not give the adapter tools, workspace access or document write permission. Input is limited to 1,000 characters and output to 2,000, each a single line. The request times out after 15 seconds and the response is capped at 16 KiB.
- In Comments, an owner selects plain prose, checks the displayed host and requests a copyedit. The request sends only the selection and fixed task. The encrypted proposal is visible to all workspace members. Owners and editors may discuss, dismiss or approve once. Removing the configuration disables new requests. Existing proposals remain reviewable.
- Approval records a reviewer first. The editor rechecks the selected passage before inserting the proposed text. If the passage changed or the tab closed, inspect the approved proposal in Resolved and compare the saved document before applying any missing change by hand. Normal room durability indicators apply.


For shared editing set `COPYEDIT_ROOM_ORIGIN` to the HTTPS origin matching `NEXT_PUBLIC_COLLAB_HOST`. The app authenticates task start and completion to the room server. A cancel action discards the result and clears presence. Text already disclosed cannot be recalled.

To use the built-in deterministic proofreader, generate an independent 32-byte URL-safe secret and store it in both `COPYEDIT_ADAPTER_TOKEN` and `SUGGESTION_TOKEN`. Use the app's own HTTPS `/api/copyedit` as `SUGGESTION_URL`. It performs bounded text substitutions without model calls or adapter storage. The reviewed proposal is retained with the encrypted discussion. Keep `SUGGESTION_WORKSPACE_IDS` limited to approved workspaces.

## Document guests

Owners can issue one pending invitation per document. A replacement cancels the prior pending link. A signed-in nonmember can redeem it once within 24 hours. The resulting grant persists until revoked. The guest reader checks access on each refresh and shows saved Markdown as inert text. It refreshes every five seconds while visible and clears content on a failed check. Guests have no workspace, room, discussion or version history privileges. Revocation cannot erase copies a recipient has already made.
