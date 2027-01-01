# Editora launch

**Multiplayer is a P0 release gate.** Two independent writers must be able to join, edit, disconnect, resume and recover the same Markdown. A viewer must be able to follow along without acquiring edit rights. Shipping the editor alone does not meet this bar.

This tracker covers the public beta of [Editora](https://editora.sh). The GitHub repository is [mkeresty/editora](https://github.com/mkeresty/editora). The baseline audit and dated pilot notes below describe earlier releases.

### 2027-01-01 · Beta checks

- **OPS-2** — Restored production in Neon to a separate branch at 01:43 ET. Read-only validation matched 22 documents, 20 room snapshots, 33 versions, 28 memberships and a checksum of document IDs, encrypted titles, bodies and Yjs snapshots. Removed the temporary branch after verification. No production rollback or cutover. The [restart rehearsal](ROOM-STAGING.md) passed with 48 clients, two abrupt terminations and 3,400 edits per run. The integrated build recovered from a save-only 503 in 5.085 seconds. Alert and recovery messages reached a local receiver. Hosted operator receipt remains open.
- **Search** — Verified the URL-prefix property in Google Search Console. The homepage is indexed and the submitted sitemap reported Success. Keep the Google verification file deployed.
- **Analytics** — [Internal browser and report filters](ANALYTICS.md) deployed. Chromium and Firefox passed the homepage suite. The QA Chrome profile opted out and the setting survived reload. The filtered production report excludes two internal December 31 identities. Historical anonymous visits cannot be separated.
- **Markdown** — Check whether edits change code fence or HTML comment context, or redirect same-document heading links. In production a GitHub link to the old heading paused the path and named the broken anchor. Correcting the fragment in review updated the open note. Cross-file references and custom HTML anchors are outside this check.
- **GH-P4** — Requires a second GitHub owner and permission for that owner's isolated repository. A repeat installation under the existing account cannot demonstrate independent access.

### 2026-12-31 · P0 Markdown reference collisions

Depends on concurrent GitHub edit review. Pause automatic merges when separate edits introduce the same new footnote ID or duplicate reference definitions. Show the label during review and preserve both versions across worker retries. The database regression and two-user Chromium journey passed, including rich editor bracket escaping. Existing shared citations and code examples remain mergeable.

### 2026-12-31 · P0 concurrent GitHub edits

Automatic folder sync now merges independent edits and provides owner review for overlapping changes. This requires an existing folder grant and document history. Acceptance covers an open room with two editors, automatic publication, both original versions in encrypted history, stale draft recovery, and access revocation. Two-user Chromium and Firefox tests passed with the GitHub fixture. All 722 unit and integration tests passed.

Production verification passed on editora.sh at 9cebee1. In the integration sandbox, independent city and day changes appeared together in an open Chrome document and published automatically (9bcd015). Competing edits to the city paused the file. Both version buttons worked, a custom resolution reached the open editor without reloading and the worker published it (a751fb4). The folder returned to active. The synthetic merge-check.md remains in the sandbox for repeat tests.

## Release status

**Product decision · 2026-12-31.** AI proofreading is out of scope permanently. Do not configure a model for copyediting or send selections to an AI service. The existing deterministic spelling and punctuation rules are a separate pilot.

[Editora](https://editora.sh) and the [Render room service](https://dashboard.render.com/web/srv-da5qkjqjobas73fjos70) deploy from `main`. The real-time endpoint is `wss://editora-collab.onrender.com`. The current database migration is [0012](drizzle/0012_demo_edits.sql).

### Public beta · 2026-12-31

- Distribution and feedback. The [sitemap](https://editora.sh/sitemap.xml) advertises the canonical homepage only. Auth, guest, invitation and workspace routes use noindex. The homepage includes a large social preview and WebApplication metadata. The README links both demonstration videos. Feedback opens a draft with a fixed subject, or copies the address, without forwarding workspace data. Verify both actions with the sidebar and the quick menu on desktop and mobile.
- A published sitemap does not confirm Google indexing. Check the canonical homepage in Search Console after ownership verification. Treat traffic from the Vercel test hostname and internal demo checks as test activity.

- The homepage leads with collaborative Markdown and two-way GitHub sync. Its primary action opens the local demo. The [analytics guide](MONITORING.md#beta-analytics) covers homepage traffic, anonymous edit counts and retained activation milestones. A production browser check caught header-only privacy signals reaching the analytics script. After adding a server check, Chromium made no analytics requests for either header. Firefox also passed the DNT check. Vercel registered a normal Chrome pageview and the demo counter accepted an empty request once per edited visit. Verification traffic is included in the initial totals.
- The [22-second recording](https://editora.sh/demo/github-sync.mp4) shows production syncing a sample note in both directions with a sandbox repository. Waiting time was shortened. The temporary membership and account were removed and syncing was stopped for the recording folder. The test exposed an extra blank paragraph when focusing an imported list. A browser regression now covers focus and editing after a final list or table.

- Revision `ebaf308` passed both GitHub Actions jobs and the production readiness probe. The signed-out demo passed three production browser checks, including typing and exporting at desktop and mobile widths.
- Verified live multiplayer, password-first linking after mailbox confirmation, Google-first duplicate signup rejection, and automatic GitHub sync in a sandbox repository. A second independent GitHub account has yet to complete the installation flow.
- The repository rename retained GitHub repository ID `1343037839`, public visibility, history and the default branch. Existing clones can run `git remote set-url origin https://github.com/mkeresty/editora.git`.

### Follow-up verification · 2026-12-30 EST

- Production revision `04a27a1` passed the [readiness probe](MONITORING.md) and four Chromium journeys. Two offline tabs kept independent encrypted drafts. Reconnecting removed one after a durable save. Reopening the other offered a separate copy and preserved the new shared text. Verified mobile creation, viewer guidance, promotion to editor and Markdown import. Confirmed one password reset email reached the intended inbox without using the code or changing the existing account. Invalid and valid codes were tested with the isolated fixture. Removed four disposable identities and rechecked 176 encrypted fields with no plaintext or pending rotation.
- All 540 automated checks and seven focused local browser journeys passed. The [restart drill](ROOM-LOAD.md) passed three times and again after logging changes. The [manual monitor](MONITORING.md) returned failure on a simulated outage. Recurring alert delivery, hosted staging capacity and managed restore are still open.

- Production revision `6dc2278` passed the new discussion and mention journeys in Chromium, Firefox and WebKit 18.4. Verified a blank-document thread across reload, a paragraph thread without highlighting, draft preservation, navigation to the passage and a separate viewer opening the correct thread from the profile bell. Read state persisted after reload. Removed nine isolated test identities. The encryption audit found no plaintext fields.

- GitHub and Google sign-in both returned to the same existing workspace in the production browser. A reload after Google sign-in retained the session. The production Neon console showed six hours of point-in-time history, no scheduled snapshots, the shared email server and optional signup verification. Scheduled snapshots require an upgrade. No live database restore, billing change or authentication policy change was made.
- Vercel and Render both served `0eda5b6`. The Vercel build verified migrations and protected data, the public room health probe passed and the private storage check rejected anonymous requests.

- Deployed the three-user regression coverage and release notes. Integrated guest access, copyeditor presence and publication from three independent worktrees. Type checking, lint, the build, 521 automated tests and all 31 local browser journeys passed. A separate browser run replaced the room process twice. Two writers preserved edits made during the outage and reopened the same merged text from storage.
- Production passed the editor regression in Chromium, Firefox and WebKit. The test measures title line height, clicks after the document and in a paragraph gap, types immediately and posts a comment from the selection menu. The initial attempt exposed asynchronous focus losing input. Synchronous ProseMirror selection and focus fixed it. Dark mode uses neutral surfaces.
- Production Chromium passed shared discussions, guest acceptance and revocation, two-writer reconnect, a read-only viewer and three simultaneous sessions across ticket renewal and removal. Cleaned up 14 disposable browser identities after verifying their scope. The storage scan authenticated 176 protected fields with zero plaintext or pending rotation.
- Completed GitHub social login, then independently authorized two private GitHub Apps installed only on the sandbox repository. Imported README.md, requested a rules-based correction, approved it and published [one reviewed commit](https://github.com/mkeresty/editora-integration-sandbox/commit/cc5b576483ee1f5d2ea23adc930f9edc5805f386). A fresh comparison matched GitHub. Suspending the reader stopped access, restoring it re-enabled comparison, and ending the session required fresh authorization. The automated provider fixture also rejected an obsolete review after a second-tab edit.
- At the time of this test, both integrations were restricted to the disposable pilot workspace. The built-in proofreader stores no input itself, uses no external model and incurs no model charge. The app stores encrypted proposals with the discussion.

### Initial production verification · 2026-12-30 EST

- 35 production checks passed. Chromium ran 27, including one HTTP readiness probe. Firefox and WebKit each repeated fresh login, permission changes, two-writer reconnect and a read-only session. The bundled WebKit driver failed during page creation on macOS 14, so the WebKit checks used a compatible Playwright 1.51.1 and WebKit 18.4 pair. No repository dependencies changed.
- Removed all 49 disposable profiles and their managed test identities after checking account markers, membership and authorship boundaries. Confirmed the pre-upgrade profile, workspace, folder, document and version IDs remained. The final encryption scan authenticated 153 protected fields in 73 rows with zero plaintext or rotation candidates.
- Rehearsed an encrypted backup restore in isolation and compared all ten application tables. The final paused snapshot matched the rehearsal. This backup excludes Neon-managed authentication. Applied migrations through 0008 to hosted PostgreSQL 18 over verified TLS. Four existing Markdown bodies differed from their room snapshots. Saved both representations as eight encrypted recovery versions without replacing either original.
- Fixed WebSocket host parsing for Render's HTTPS URL and retained upstream Neon OAuth changes. Verified Vercel readiness, HSTS, the private endpoint's anonymous denial and Render's authenticated storage check.
- Tested with independent temporary hosted identities. Both writers converged after simultaneous edits, a disconnect, edits on both sides and a cold reopen. A three-user Chromium session validated presence, read-only access, grant renewal, removal and continued delivery to authorized peers. The removed viewer received no later edit. A test assertion initially used the wrong matcher for a read-only div. Checking its actual contenteditable attribute fixed the test.
- Tested hosted sign-up, fresh password login, secure HttpOnly session cookies, anonymous return links, workspace isolation, search, discussions, mentions, conflict handling, history, Markdown import and export, collections, deletion, keyboard commands and narrow screens. Google and GitHub reached their provider pages. At this stage the checks stopped at the provider pages. Legacy-account OTP, GitHub App and AI fixture cases ran locally only.

The remaining gates are listed below. Historical audit and initial verification counts describe the earlier release.

| Remaining work | Current boundary | Evidence needed to close |
| --- | --- | --- |
| OPS-2 | Both social callbacks, multiplayer, TLS, a logical backup restore and isolated process recovery passed. Retention is six hours. | Verify outage and recovery delivery to the operator. Managed restore and production-build staging load passed on January 1. Hosted capacity remains unmeasured. |
| GH-P4 | Public installation links and owner isolation passed. | Confirm installation and sync with a second GitHub account on its own test repository. |


**Operational limits.** Keep unsaved tabs open. The live session keeps pending changes in memory. Browser recovery is best effort and requires the same account, browser storage and edit access within seven days. Clearing site data or rotating the content key can make drafts unrecoverable. Existing room capabilities expire in at most two minutes. Storage checks the writer's current role again before committing. Rich editing can normalize raw HTML. Import preserves the original Markdown in version one.

### Verification evidence

| Local check | Result |
| --- | --- |
| Frozen dependencies, route generation, TypeScript, lint and production build | Passed in a clean checkout |
| Unit, PostgreSQL, WebSocket and simulated integration checks | 485 passed across 45 test files |
| Chromium against the built app | 27 passed without retries or skips. The strengthened workspace reload check passed three further runs. |
| PostgreSQL 19 | Migrations through 0008 replayed with no schema drift. The populated upgrade and rotation authenticated 399 protected values with zero plaintext remaining. |


## Baseline audit · 2026-12-30 · 8265a12

- Next App Router, Neon Auth, Drizzle migrations, personal provisioning, document and collection CRUD, rich and source Markdown editing, export, shortcuts and a palette exist. The README still describes an earlier foundation build.
- The workspace switcher renders inert entries. The layout, creation actions and recents disagree about which workspace is active. Join links mutate on GET. Regeneration is available to every member, and concurrent requests can issue multiple links.
- Several mutation helpers ignore a null document lookup, and a folder ID can cross workspace boundaries. The schema has no viewer. The editor Share control has no working invitation flow.
- The Hocuspocus runtime exists. Two clients can seed a cold room twice. Failed loads open empty rooms. Independent browser Markdown writes and server binary snapshots can commit different revisions. A dropped socket can leave the editor bound to a destroyed provider. Presence names are supplied by browsers.
- The multiplayer test can silently skip, signs up against a hosted service, and covers sequential edits only. The initial 110 unit tests pass. No local Docker or PostgreSQL executable was available.
- The document_version table is unused. Palette matching is local and title-only. No discussion, GitHub publishing, AI review, activity or guest data model exists. See [architecture](ARCHITECTURE.md) and [original spec](TASK.md) for scope and tradeoffs.

## Implementation tickets

Each row defines its acceptance tests. Dependencies refer to the interfaces below for parallel development and to completed checks before closing a ticket.

| Ticket | Priority | State | Depends on | Acceptance criteria |
| --- | --- | --- | --- | --- |
| ARCH-1 Shared contract | P0 | Done | — | Record role, room, persistence and navigation contracts before implementation. Assign disjoint worktrees. |
| ACL-1 Access boundary | P0 | Verified locally | ARCH-1 | Add viewer migration. Reject foreign or missing document and folder IDs and all viewer mutations. Demonstrate owner and editor success against PostgreSQL. |
| AUTH-1 Account linking | P0 | Verified locally | ARCH-1 | An unverified Neon identity cannot claim an older account. Offer a recovery path and prove only one concurrent verified claim wins. |
| ACL-2 Manage access | P0 | Verified locally | ACL-1, SHARE-1, MP-2 | Owners can change or remove non-owner memberships. Deny writes after removal. Renew live grants, disconnect on role change or expiry and never replay edits under a different identity. |
| SHARE-1 Invitations | P0 | Verified locally | ACL-1 | Only owners issue or rotate editor and viewer links. Concurrent requests agree. Rotated links fail and existing roles survive redemption. |
| WS-1 Shared workspaces | P0 | Verified locally | ACL-1, SHARE-1 | Explicitly join and switch. Deep links, tree, recents and creations target the displayed workspace. Reload preserves the selection. Hide viewer write commands. |
| MP-1 Realtime client | P0 | Verified locally | ARCH-1, MP-2 | Show authenticated peers and selections, bind once after sync, reconnect with pending edits, expose failures and retry. Show saved only for durable changes. |
| MP-2 Room authority | P0 | Verified locally | ARCH-1, ACL-1 | Signed document tickets enforce read-only sockets. Seed once before sync. Fail closed on cold-load errors. Atomically persist Yjs and Markdown, acknowledge only committed snapshots and recover after storage errors. |
| ED-1 Editor integrity | P0 | Verified locally | MP-1, MP-2 | Guard source drafts against peer edits, prevent stale title and body overwrites, provide member-only copy link, keep solo shortcuts and export. |
| ENC-1 Hosted content | P0 | Verified locally | ARCH-1 | Encrypt Markdown, Yjs, titles, versions, comments, anchors, names, local profile fields and invites with a server-held key. Verify raw rows, authenticated failure, exact lookup and scoped search. |
| ENC-2 Existing data | P0 | Verified locally | ENC-1 | Support dry run, atomic offline backfill, verification and key rotation. No automatic plaintext fallback. Block rollout with missing keys or pending conversion. |
| ENC-3 Transport | P0 | Verified locally | ARCH-1 | Require verified Postgres TLS for remote hosts, HTTPS callbacks, WSS and distinct secrets in production. Reject misconfiguration before production migrations. |
| QA-1 Launch suite | P0 | Verified locally | ACL-1, WS-1, MP-1, MP-2, ED-1 | Run mandatory concurrent writer, presence, viewer, denied access, recovery, persistence and navigation checks against isolated services. Gate CI on schema, unit, browser, lint, types and production build. |
| OPS-1 Release preparation | P0 | Verified locally | QA-1, ENC-2, ENC-3 | Document service setup, compatible rollout and rollback. Remove temporary OAuth debug tracing. Verify migration replay and production build without production secrets. |
| OPS-2 Hosted verification | P0 | Live, partial | OPS-1 | Verify real Neon login, OAuth redirect and signed cookies on the approved host. Run cold-start, connection loss and restore checks in staging with service logs and alerts. |
| SEARCH-1 Discovery | P1 | Verified locally | WS-1 | Keyboard palette returns scoped title and content matches with bounded results. Ignore stale replies and exclude other workspaces. |
| HIST-1 Revisions | P1 | Verified locally | ACL-1, MP-2 | Save meaningful attributed versions and list them in order. Preserve prior versions and prevent duplicate numbers on concurrent saves. |
| HIST-2 Review and restore | P1 | Verified locally | HIST-1 | Compare Markdown and restore through the active editor with confirmation. Peers converge. A viewer can inspect but cannot restore. |
| TALK-1 Discussions | P1 | Verified locally | ACL-1, MP-1 | Persist anchored threads, replies and resolution across concurrent edits. Restrict read and write to appropriate roles. |
| TALK-2 Mentions | P1 | Verified locally | TALK-1 | Resolve workspace identities, notify once per mention and exclude users who lost access. |
| PORT-1 Local import | P1 | Verified locally | ACL-1, HIST-1 | Import a UTF-8 .md or .markdown file up to 512 KiB as a new document. Preserve version one. Retain images and tables through live editing. |
| GIT-1 Repository import | P1 | Production sandbox | ACL-1, ENC-1, PORT-1 | Authorize a GitHub installation, map paths to stable IDs and import Markdown without overwriting existing edits. |
| GIT-1A Live GitHub check | P1 | Production sandbox | GIT-1, OPS-2 | Install a read-only GitHub App on a sandbox repo. Verify consent, private file import, revocation and correct upstream comparison with no outbound write. |
| GIT-2 Publishing | P1 | Production sandbox | GIT-1A, HIST-2 | Preview diffs, detect upstream conflicts and require authorized explicit commit or PR publication. |
| GIT-3 New destinations | P1 | Local browser passed | GIT-2 | Owners can choose an unlinked note and new Markdown path on an existing branch, preview saved content and approve a first commit. Reject occupied paths and stale approvals. Enforce one link per note and one note per workspace destination. |
| GIT-4 Directory connections | P1 | Local browser passed | GIT-3, WS-1, ENC-1 | Connect multiple repository directories per workspace. List eligible paths, import a consistent selection into a collection, reopen linked notes and compare edits. Keep imported notes on disconnect. Restrict connections to owners. |
| AI-1 Shared suggestions | P1 | Verified locally | HIST-2, MP-1, TALK-1, ENC-1 | Separate the assistant from the requester, share proposals, limit input to the selection and apply only explicitly approved text. |
| AI-1A Provider | P1 | Verified with fixtures | ENC-3 | Require an operator-configured HTTPS adapter. Constrain payload, output size, task, time and redirects. No default provider or document upload. |
| AI-1B Review | P1 | Verified locally | TALK-1, ENC-1 | Persist encrypted proposals, serialize decisions, attribute the reviewer, disallow generic resolution and deny unauthorized access. |
| AI-1C Editor | P1 | Verified locally | AI-1A, AI-1B | Show disclosure, original, proposal and actor in Comments. Preserve surrounding edits. Refuse stale selections and repeated approval. |
| AI-2 AI proofreading | — | Cancelled by owner | None | Excluded from launch and future plans. Keep the existing rules-only pilot separate. |
| AI-3 Live agent presence | P1 | Verified | AI-1, MP-2 | Give active tasks a separate authenticated identity and selection. Remove presence on cancellation or completion. Do not grant model write access. |
| ACT-1 Activity | P2 | Verified locally | HIST-1, TALK-1 | Page through scoped events with actor, time and working links. Avoid exposing private document content. |
| GUEST-1 Guest access | P2 | Production verified | ACL-1, SHARE-1 | Grant and revoke document-only access without revealing workspace navigation or unrelated documents. |
| REC-1 Device recovery | P0 | Production verified | ENC-1, MP-1 | Two offline tabs write independent encrypted drafts. Close one and reconnect the other. Restore a copy after reload without replacing peer changes. |
| LOAD-1 Process recovery | P0 | Local drill passed | MP-2 | [48 clients and two restarts](ROOM-LOAD.md) retain 1,000 edits, block viewer writes and match encrypted storage. Hosted capacity remains unmeasured. |
| OPS-3 Monitoring | P0 | On demand | OPS-2 | [Live probe](MONITORING.md) checks HSTS, sign-in, anonymous denial and room readiness. Simulated outage fails after retries. Confirm delivery to an operator before closing. |
| AUTH-2 Password recovery | P0 | Live delivery, reset with fixture | AUTH-1 | Check invalid and valid codes and return to the original sign-in destination. Verify delivery in a real inbox. |
| START-1 Onboarding | P1 | Production verified | WS-1 | Show role-aware create and import actions, sharing and comments on empty workspaces. Test narrow screens and permission changes. |

[GitHub auto-sync research and proposed tickets](GITHUB-SYNC.md) cover background commits, reviewed pulls and optional PRs. Manual publication remains the active policy.

## Shared interfaces and decisions

- The user selected server-managed encryption at rest plus TLS. Apply this to all hosted work, including the hosted working copy of any Git-backed document. GitHub may store ordinary Markdown when publishing is explicitly authorized. Decryption in the trusted app and live room is expected. Keep the database key on the app and maintenance hosts only. Keep identifiers, roles, timestamps and relations queryable. Separate authenticated fields from keyed exact lookup values. Search authorized plaintext in bounded batches in server memory.

- Roles belong to workspace membership. Owners manage invitations. Owners and members edit. Viewers read and receive presence. A copied document URL grants no additional access. Join requires authenticated confirmation.
- The active workspace cookie is a preference. Resolve it against memberships and use explicit workspace IDs for creates. Document deep links derive scope from a membership-checked lookup.
- One Hocuspocus process owns each document UUID. A signed, short-lived room ticket includes identity and write capability. Presence uses that identity. Markdown remains portable at rest. In realtime mode the server alone seeds the default Yjs fragment and commits its Markdown and binary state together. Title writes are separate. Solo body saves invalidate the binary state.
- The server sends a stateless saved message carrying base64 Y.encodeSnapshot, including deletions, only after durable storage, and save-error on failure. Reconnects retain the local Y.Doc. A failed bootstrap must never become a blank editable document.
- Integration branch is codex/editorial-launch. The access, workspace and realtime agents worked in isolated Git worktrees. Their changes were reviewed and integrated on this branch. The temporary worktrees were removed after integration. No production migrations, publishing or external messages are part of local verification.

### Suggestion interface

- A workspace owner may explicitly request a copyedit for one selected passage. The app only transmits the selected plain text and fixed task to an operator-configured adapter after disclosure. Suggestions are disabled without configuration. No browser-provided endpoint, credentials, arbitrary tools or direct model writes.
- Store proposals on anchored discussion threads. All members may inspect them, editors and owners may approve or dismiss once. The decision and reviewer are recorded separately from the resulting ordinary collaborative edit. Recheck the exact range immediately before inserting plain text. A stale selection must never replace another passage. If application fails after approval, retain the reviewed proposal for manual recovery.
- The shared provider exports `suggestionHost()` and `requestCopyedit(text)`. Thread results have an optional `suggestion` with `replacement` and nullable `decision`. The actions are `requestSuggestionAction(documentId, anchor, disclosedHost)` and `decideSuggestionAction(documentId, threadId, decision)`. Peers reuse the existing discussion invalidation event and reload through authorized reads.

## Release checklist

1. Complete the [offline encryption upgrade](DEPLOYMENT.md#offline-encryption-upgrade) for existing installations. Stop older app and room writers. Confirm encrypted host storage and backups, key custody, retention settings and a restored backup.
2. Run the [release verification suite](DEVELOPMENT.md#verification). Use the same revision on both services. Monitor the room service’s `/healthz` endpoint and alert on save failures, readiness failures and restarts.
3. Verify OAuth callbacks and email delivery with approved test identities. Repeat multiplayer checks after a cold start and a controlled staging restart.
4. Keep GitHub connections owner-authorized and the rules-only pilot restricted to approved workspaces. Use separate reader and publisher authorizations and test revocation. Guest invitations grant access to a single saved document.

## Progress and blockers

- 2026-12-30 — GIT-4 adds migration 0010 for encrypted directory connections. Applied and replayed locally. Tested two Markdown files, preserved edits, a sidebar return to the connected folder, comparison and disconnect with a simulated provider in Chromium. Database tests verify that mixed revisions roll back the batch and concurrent connects do not create duplicate collections. GitHub remains sandbox-only. No automatic sync or additional installation permissions are enabled.

- 2026-12-30 — GIT-3 passed the built app in Chromium with simulated GitHub responses. Verified an occupied path is refused, edits invalidate the preview, an approved nested file links back to the existing note, and a second comparison matches. All 566 automated tests passed, including simultaneous publication to one path and competing destinations for one note. No additional live GitHub commit was made. The pilot remains restricted to the approved workspace and sandbox repository.

- 2026-12-30 — TALK-1 and TALK-2 now cover whole-document comments, cursor paragraph targeting and the profile bell. Document threads use an encrypted empty quote with no positions. Passage threads keep existing relative positions. Suggestions still require explicit selected text. Owners and editors can post, viewers can read and document-only guests have no discussion access.

- 2026-12-30 — Recovered the launch discussion, audited the baseline and assigned three parallel worktrees. Integrated the additive viewer migration and permission predicates. Started disposable loopback PostgreSQL for migrations and regression tests.
- 2026-12-30 — Production upgrade and live testing recorded above. Keep the existing domain and production identity.
- 2026-12-30 — Integrated ACL, role-specific invites, switching, realtime server and editor, bounded search and attributed revision storage. The first integrated PostgreSQL and socket suite passed 145 tests. Twelve Chromium journeys passed with the local auth fixture. The first two-writer run exposed platform-dependent caret placement in the test. Targeting the paragraph explicitly fixed the assertion.
- 2026-12-30 — A second work cycle covers review and restore, responsive controls, and quoted discussions. Applied the additive thread migration on the test database. Comments attach to paired Yjs relative positions, with a unique quote fallback for solo documents. Viewers can read threads.
- 2026-12-30 — Integrated restore, discussions, mentions, inbox, account linking and local Markdown import. Browser checks passed for peer restore, narrower screens, offline title convergence, thread replies, unread links, viewer controls and file selection. Import round-trip review found an image-only paragraph failure and dropped tables. The realtime worktree is handling both. The access worktree is adding membership management. The workspace worktree is implementing scoped activity.
- 2026-12-30 — Integrated live permission renewal, member management, legacy recovery, activity and portable Markdown handling. A competing rename now requires an explicit choice. Verified that image references survive the browser round trip without requests to the image host. Raw HTML can still normalize in rich editing.
- 2026-12-30 — Added the encryption release gates. Applied 0006 locally. The encrypted data layer passed 209 tests with content search excluded while the encrypted search implementation was in progress. The access worktree owns transport checks, realtime owns the offline backfill and workspace owns authorized search.
- 2026-12-30 — Rehearsed an offline upgrade with 191 synthetic rows. Three duplicate workspace slugs from mixed test builds rolled back the transaction. Reconciled only those fixtures, added safe duplicate detection and blocked release against populated legacy schemas. Verified all 399 protected values, zero changes on repeat and all 399 after key rotation.
- 2026-12-30 — Added encrypted GitHub source mappings, owner authorization, installation checks, commit-pinned import and repeat comparison. External APIs were mocked. The updated invitation flow keeps new credentials out of request URLs. Moved the Next.js proxy beside the app and verified signed-out deep links preserve their destination.
- 2026-12-30 — A clean storage release and migration replay passed through 0007. Schema generation found no drift. The PostgreSQL, unit, socket and mocked integration run passed 373 tests in 42 suites. Frozen installation, Next route generation, TypeScript, lint and the production build passed. Local production browser verification exposed a missing form Origin after client navigation. Full navigation to the GitHub screen preserves the origin check. The focused test now passes.
- 2026-12-30 — Excluded cursor decorations from document comparisons and scoped the title conflict check to its action buttons. All nine focused repeat runs and all 25 production-build browser tests passed with no retries. QA-1 and OPS-1 local gates passed.
- 2026-12-30 — Assigned three fresh worktrees for AI-1. Integrated migration 0008, provider validation, approval transactions and anchor guards. Eight concurrent reviewers produced one decision. The adapter is disabled until specific workspaces are enabled. The app checks that the owner saw the configured host. No real model requests were sent.
- 2026-12-30 — Integrated the copyediting workflow and confirmed two passes each of approval and stale dismissal using a loopback HTTPS fixture with a temporary trusted certificate. The adapter rejected extra fields and received only the selected test sentence and task. Approval propagated to both editors and survived reload. The stale proposal never replaced the peer edit. The document store and proposals were verified independently.
- 2026-12-30 — Repeated frozen installation, schema migration and replay, lint, type checking and production build in a clean checkout with an empty PostgreSQL database and no developer environment file. Added runtime HTTPS enforcement for non-Vercel authentication and a one-year HSTS response policy for the app host. The expanded database, socket and unit test suite passed all 484 tests.
- 2026-12-30 — Tested rotation on every protected field, including proposals and GitHub source data. The rotated source identity still resolved. The populated database passed the release preflight and reported 399 authenticated values across 191 rows and zero plaintext. The full automated suite reached 485 passing tests across 45 suites.
- 2026-12-30 — The clean checkout passed all 27 Chromium journeys. Next.js logged two stream cancellations after the final test. A later run passed the HSTS assertion and exposed a premature access check while a modal made the roster inert. The test now waits for the committed removal and a visible roster before requesting another room ticket. All five focused repetitions returned the expected denial.
- 2026-12-30 — The integrated production build passed all 27 Chromium journeys with no retries or skips, including authenticated storage readiness and the HTTPS header check. The two end-of-run response stream cancellations recurred after the last workspace test. That test now also waits for the reloaded editor to reconnect and show saved text. All three focused runs passed without the cancellations. TypeScript and lint passed again.

## Automatic GitHub folder sync · historical pilot

The public rollout below supersedes this pilot’s repository restrictions.

- GH-S1 (implemented, migration 0011) requires the directory and publisher pilots. An owner explicitly authorizes one folder. Encrypt the grant, rotate tokens, check scope and ownership on each pass, and erase the grant on stop or disconnect.
- GH-S2 (implemented, depends on S1) discovers nested Markdown, imports in batches, and commits saved edits and new notes against a pinned branch head. No per-file selection or commit review. Preserve both versions on divergent edits and deletions. Recover a lost commit response without duplicating a note.
- GH-S3 (implemented, depends on S2 and multiplayer P0) propagates GitHub updates to active rooms. Record racing drafts in history and retry missed notifications. Requires the matching room service deployment.
- GH-S4 (verified, depends on S1–3) exercises the deployed sandbox with synthetic files under sync-pilot-1230. Local PostgreSQL suite and six GitHub browser tests passed. Production scope stays limited to the sandbox.
- GH-S4 passed in production on revision `92757c5` with migration 0011. The real sandbox reader and publisher authorized an isolated workspace. The background worker imported two files including a nested path. The browser edited [welcome.md](https://github.com/mkeresty/editora-integration-sandbox/commit/c41579df82352616a35a5bb0e43f120e2c764c64), then displayed an external change in the open room without reload. GitHub discovered [a new Editora note](https://github.com/mkeresty/editora-integration-sandbox/commit/9e06bf30d4f799d6b7681e3491c336cf07b59c82) and Editora discovered added.md. A [concurrent GitHub edit](https://github.com/mkeresty/editora-integration-sandbox/commit/3a5a84392935170710555ceddf324bd59125714c) left both drafts intact and flagged the path. Matching the two bodies returned sync to active. No other repository or workspace was synchronized.
- Follow-up includes collaborator-facing sync labels, visible sidebar refresh, read retry ordering, regression coverage for overlapping roots and lost ownership, and isolated fixture data across browsers. Broader rollout still requires repository allowlisting and an always-awake scheduler.
- Production revision `32974bf` displayed the publication notice in two open tabs. Both received [a GitHub change](https://github.com/mkeresty/editora-integration-sandbox/commit/86ffa5b09b69d6d0e578eae4d6812b111315a385) without reloading. Stop sync cleared the encrypted grant and a subsequent local edit stayed local. The test note was restored, the temporary reader session ended and the sandbox collection remains connected with sync off. The automatic journey passed locally on Chromium, Firefox and WebKit 18.4. WebKit used Playwright 1.51.1, a loopback TLS wrapper and a simulated OAuth return using HTML navigation. The manual publisher regression now waits for the callback before opening the folder form.

## Public GitHub connections · 2026-12-31

| Ticket | Dependencies | Acceptance and evidence |
| --- | --- | --- |
| GH-P1 · Public scope | GH-S4 | Implemented. Standalone wildcards support all owners and authorized repositories. Keep explicit allowlists and disabled modes. Check membership, repository identity and installation rights on each pass. |
| GH-P2 · Owner setup | GH-P1 | Implemented. Display installation links with no workspace data, explain repository selection and organization approval, and retain explicit consent for each synchronized folder. |
| GH-P3 · Shared queue | GH-S3 | PostgreSQL regression passed. A workspace with 97 folders does not exclude an independent owner. Three concurrent workspaces maximum and one worker per workspace per poll. |
| GH-P4 · Release | GH-P1–3 | Public access requires two publicly installable registrations, verified install links and public production scopes. Live. Both public App IDs and read/write permissions matched GitHub. Production deployment editora-407y4ry58 passed a two-owner Chromium check of the install URLs, OAuth redirects and cross-workspace denial. Removed both synthetic identities. A second independent GitHub account installation remains unverified. No new permissions on existing owner repositories. |

The integrated build, lint and 658 automated checks passed. Two isolated browser sessions using the GitHub fixture could connect their own authorized repositories. A cross-workspace consent attempt and a request for a repository outside the user's installation were both denied. The production probe now verifies anonymous sync requests fail.

## GitHub-only editing · 2026-12-31

| Ticket | Dependencies | Acceptance and evidence |
| --- | --- | --- |
| GH-D1 · Personal file access | GH-P1, GH-P2 | Route limits requests to the owner, selected installation, regular Markdown and same origin. Read and commit without creating a document, folder, history or background grant. Require the expected file revision and branch head. |
| GH-D2 · Storage choice | GH-D1 | Make GitHub only available before importing. Explain temporary processing, local recovery and existing syncs. Require explicit consent for automatic commits. Keep conflicting edits recoverable. |
| GH-D3 · Release | GH-D1, GH-D2 | Verify exact Markdown, manual and automatic commits, stale drafts, owner isolation and zero new workspace content rows. Verify production setup and access boundaries. |

The GitHub-only editor uses the existing signed-in account, owner check and short-lived encrypted browser cookies. File contents pass through Editora over TLS and are excluded from application storage. Do not add payload logging, analytics or request capture to this route. The choice applies to the file opened here. It does not migrate or delete existing hosted copies or cancel existing syncs. Existing workspace editing remains the mode for multiplayer, search, comments and background sync.

GH-D1 and GH-D2 implemented. GH-D3 local verification passed the production build, lint, 669 checks with local PostgreSQL and all eight GitHub browser journeys. Chromium and Firefox both verified same-tab reload recovery, a separate tab reading the original file, automatic and manual saves, conflict preservation, and zero document and folder rows. Browser writes used the GitHub fixture. The release check uses two fresh production owners to verify the disclosure and denial of missing grants and foreign workspace requests.

GH-D3 passed on editora.sh at `a0cab3e`. Two fresh Chromium owners saw the storage choice. Requests without GitHub authorization returned 401 and a foreign workspace returned 403. Both temporary identities were removed. Chrome connected the existing sandbox Reader and Publisher, browsed five Markdown files, and opened the README read-only before Publisher consent. On the synthetic added.md file, [automatic save](https://github.com/mkeresty/editora-integration-sandbox/commit/e4c7ac6aa6867e1b1be70557291ccb82ea714add) and [manual restore](https://github.com/mkeresty/editora-integration-sandbox/commit/094ce34b0e24b7fb11b598059829ed575de5b173) were verified by independent GitHub reads. The final bytes and blob SHA matched the original. The browser session was disconnected. Existing folder sync remained off. No separate GitHub account was available to complete an external installation.

The full release run caught an intermittent multiplayer test setup failure. One writer inserted into the heading before the shared paragraph selection was stable. The test now verifies both editable carets after paint and retries only positioning. All convergence, heading, offline and durable reopen assertions remain. Six consecutive local two-writer runs passed. This change targets the test harness. It does not establish a fix for every possible interactive focus race.

## Homepage · 2026-12-31

Replaced the invented shared document card with light and dark captures of the real editor in a two-user fixture workspace. The homepage switches between formatted text and Markdown, using separate phone and desktop captures. Production build, targeted lint and a Chromium regression for sign-in, signup, theme, viewport and preview switching passed locally.

### HOME-2 · Anonymous editor

Supersedes the screenshot preview. Shares the production Tiptap extensions, toolbar and Markdown source controls. Three synthetic notes use tab session storage with in-memory fallback. No room provider, server save, signup or sync grant is created. Visitors can download a Markdown file or confirm reset of all three notes. The desktop and mobile browser tests verify editing, source conversion, reload, export, reset and absence of typed markers from network traffic. A separate test covers blocked storage, switching notes and cancellation. The production build, lint, 669 automated checks and all three local demo browser tests passed.

### TALK · Comments panel refinement

Quoted passages use the document serif and quotation marks without a rule or tinted block. Thread filters, scope and compose actions have distinct treatments. Empty submissions stay disabled without a native validation popup. Verified the production build locally with seven Chromium journeys including the narrow light and dark panel check, threaded replies, mentions, resolution and paragraph navigation.

## Workspace navigation and keyboard access · 2026-12-31

| Ticket | Dependencies | Acceptance and verification |
| --- | --- | --- |
| GH-UI | GH-D1, workspace membership | GitHub files and GitHub only use the selected workspace shell, center in its available width and stack on phones. Owners can open the repository, folder and file on GitHub. Links encode the selected ref and path. Linked document metadata stays owner-only. |
| KEY-1 | GH-UI, editor and tree controls | One registry drives the quick menu, key bindings and shortcut help. Only applicable actions appear. Shortcut codes bypass workspace search. Selection formatting, title focus, comment opening, GitHub navigation and delete confirmation passed in Chromium. |
| AUTH-3 · verified | AUTH-1, Neon provider behavior | The password-first workspace reopened after verification and Google sign-in. Duplicate password registration on a Google account returned 422 and granted no session. See the provider checks below. |

Use Cmd or Ctrl with K to search commands and documents, P to search documents only, and / to browse shortcuts. Cmd or Ctrl with Alt and G opens GitHub files. For a code, open the quick menu, type the colon and both letters, then press Enter. Examples include `:go` for GitHub only, `:gf` for a linked note’s source, `:mi` for mentions and `:vh` for version history. Some commands focus a review or consent control. Approval, destructive confirmations and form completion remain explicit.

Local verification includes the production build, lint, 685 unit and PostgreSQL checks, responsive screenshots and GitHub fixture journeys. The GitHub fixture covers manual publishing, folder sync, conflicts and direct edits without writing to a live repository.

## AUTH-3 · Verified sign-in linking

Editora checks verification before sharing a profile between different identities. A verified secondary address cannot claim an unverified primary. When the provider combines a password and OAuth under one ID, Editora checks credential order and whether the password owner had verified before linking. A password-first account without that proof must complete mailbox recovery and sign in again. Existing sign-in sessions older than the password change cannot reopen the combined profile. Standalone accounts can use **Account → Verify email** or the quick menu code `:ve`.

PostgreSQL tests cover both orders, legacy claims, address changes and competing claims. Mixed-provider tests simulate provider records and fresh versus stale sessions. Chromium covered the verification form, incorrect codes and account menu. The production gate requires a real verified password signup followed by Google, plus duplicate password signup rejection on a Google-first account. No password should be added to the existing Google-first account during testing.

AUTH-3 production verification on 2026-12-31. The email-first owner verified by email and added Google. The first callback revealed a managed timestamp returned as a string. Revision 6377dfb compares numeric epoch milliseconds instead. The same session reopened the original workspace with one verified profile and both methods. The Google-first owner retained both memberships after an approved stale identity repair. Duplicate password registration returned 422, displayed guidance and granted no session. No password provider was added. New unverified signups now land on the verification page. A standalone account still has access to its own workspace, while linking requires verification.
