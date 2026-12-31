# Development

## Local workspace

Install Bun 1.4, Node 22+ and Docker or a local PostgreSQL 17 server. Run `bun install --frozen-lockfile`. Copy `.env.example` to `.env.local` if you do not already have a local configuration. Keep secrets out of version control.

1. Run `docker compose up -d`. The default local database is `editora`.
2. Configure `DATABASE_URL` and the branch-specific `NEON_AUTH_BASE_URL`. Add `http://localhost:3000` to the branch's authorized app origins. Generate separate values with `openssl rand -base64 32` for `CONTENT_ENCRYPTION_KEY`, `NEON_AUTH_COOKIE_SECRET` and `COLLAB_API_SECRET`. Keep the content key across restarts.
3. Run `bun run db:migrate`. For databases created before encrypted storage, complete the [offline upgrade](DEPLOYMENT.md#offline-encryption-upgrade) first.
4. Run `bun run collab` with `APP_URL=http://localhost:3000` and the matching shared secret. In another terminal run `bun run dev` with `NEXT_PUBLIC_COLLAB_HOST=127.0.0.1:1999`. Run `curl --fail http://127.0.0.1:1999/healthz` once both are running.
5. Sign up at [localhost](http://localhost:3000/sign-up). The first authenticated visit provisions a workspace. Use a second browser profile to try invitations, selections and offline recovery.

For isolated solo debugging, clear `NEXT_PUBLIC_COLLAB_HOST` and restart Next.js. Stop all room writers first. A solo body save invalidates the document's stored Yjs state. A production release requires multiplayer.

## Authentication and data

Neon Auth manages credentials and sessions through the app’s `/api/auth` proxy. Configure email delivery for verification and recovery. Use the provider callback URLs shown in the Neon console for Google and GitHub sign-in. The GitHub Apps for file access use a separate callback described in the [deployment guide](DEPLOYMENT.md#optional-github-app).

New unverified password signups open the verification screen. Choose **Send verification email** and follow the link or enter the code. A matching email alone cannot grant another identity access to a linked profile. Verify the original account first. A verified identity can claim an unlinked legacy profile. If Neon combines an older unverified password credential with OAuth under one ID, recovery may require an email-code password reset followed by a fresh sign-in.

For hosted deployments, point `DATABASE_URL` at the same Neon branch as Auth. [Provider checks](src/lib/auth/provider-link.ts) read verification and account metadata from `neon_auth."user"` and `neon_auth.account`. Loopback databases skip these managed-table queries for local fixtures. Exercise provider linking on a real test branch before release.

The database schema is in `src/db/schema.ts`. Keep encrypted columns in the inventory in `src/db/encryption.ts`. Drizzle applies the field codecs on typed reads and writes. Raw SQL needs explicit codecs. Plaintext equality, sorting and substring searches on protected columns must run on authorized decoded values. Indexed exact lookups use separate keyed digests. Generate SQL with `bun run db:generate --name <change>`, review the SQL and metadata and replay migrations on an empty local database. Keep applied migrations immutable.

## Verification

Use a dedicated, disposable loopback database. Browser tests create synthetic records with an ephemeral key. Keep regular development data in a separate database. Stop any Next.js dev process using this checkout before running Playwright. Install OpenSSL 1.1.1 or newer for the temporary adapter certificate. Stop any other service on ports 1999, 3100, 3198 and 3199.

```bash
docker compose exec db createdb -U postgres editora_test   # once
export TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/editora_test
export DATABASE_URL="$TEST_DATABASE_URL"
bun run db:migrate
bun run db:migrate  # check that a second run is safe
bun run typegen
bun run typecheck
bun run lint
bun run test
bunx playwright install chromium
NEON_AUTH_BASE_URL=http://127.0.0.1:3198/auth NEON_AUTH_COOKIE_SECRET="$(openssl rand -base64 32)" NEXT_PUBLIC_COLLAB_HOST=127.0.0.1:1999 bun run build
E2E_PRODUCTION=1 bun run test:e2e --workers=1
```

- `bun run test` always covers pure logic and real WebSocket clients. Setting `TEST_DATABASE_URL` enables the PostgreSQL suites, including authorization races, encryption, offline migration, history and activity.
- For fast iteration, `bun run test:e2e` without the production flag starts Next.js in development mode. CI exercises the built application with one browser worker.
- Playwright starts a loopback Neon Auth HTTP fixture, an HTTPS copyediting fixture, Next.js and the room server. The temporary certificate is trusted only by the test app. The adapter accepts a fixed synthetic selection and rejects extra context. It exercises the real session proxy and authenticated actions. It does not exercise hosted OAuth, provider email delivery, production TLS termination or provider backups.
- `E2E_EXTERNAL_SERVER=1` targets an already-running local stack and skips fixture-only setup. `E2E_HOSTED_AUTH=1` opts into configured hosted auth and can create external test accounts. Use only with a dedicated authorized sandbox. Neither flag belongs in the default CI job.
- The suite covers simultaneous edits, a viewer socket, reconnect, access changes, source and title conflicts, history restore, mobile controls, search, mentions and import. Any user-facing data in local test traces is synthetic. Avoid capturing traces with live accounts.

## Conventions

Read the installed Next.js guides called out by [AGENTS.md](AGENTS.md). Keep feature logic under `src/features` and server access rules under `src/lib`. Use strict TypeScript and source-owned shadcn/ui primitives with semantic theme tokens. Treat an active-workspace cookie as a preference. Enforce membership and mutation permissions at the data boundary.

### Crash recovery

After the ordinary browser test server exits, run `E2E_RESTART=1 E2E_PRODUCTION=1 bun run test:e2e --workers=1` with the same local test database and built application. The test owns a disposable room process on port 1999. Two browser sessions edit during an outage, converge on restart and reopen after another process replacement. The test rejects external servers and hosted authentication.
