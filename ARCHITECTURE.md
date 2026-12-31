# Editora architecture

Editora runs a Next.js application and a long-lived collaboration service. The application serves the editor, checks access and reads and writes PostgreSQL through Drizzle. The collaboration service hosts Hocuspocus rooms and runs the optional GitHub sync worker. See the [schema](src/db/schema.ts), [deployment runbook](DEPLOYMENT.md) and [launch tracker](LAUNCH.md) for details.

## Identity and access

Neon Auth manages credentials and sessions. An application profile carries workspace memberships. When identities share an address, [provider checks](src/lib/auth/provider-link.ts) guard access to the original profile. See [authentication and data](DEVELOPMENT.md#authentication-and-data) for setup.

Owners can grant editing or viewing rights, rotate invitation links, change roles and remove members. Grants cover a workspace. Document links require existing access. A server-authorized workspace ID determines all reads and writes. Read-only guest links are a separate document-scoped capability. Guests see saved Markdown.

## Multiplayer and recovery

Each open document has one Hocuspocus authority. A short-lived signed grant identifies the document, identity and role capability. Renewal checks membership. The room service seeds Yjs once, persists Markdown and the corresponding binary snapshot atomically against a revision, and acknowledges the exact committed snapshot including deletions. Clients retry pending edits in memory. A device draft can also survive a closed tab for up to seven days when browser storage is available. Titles use a separate expected-value check. Source conflicts require an explicit decision.

A document row lock serializes version numbers. Automatic checkpoints capture the first meaningful change and subsequent changed drafts at least five minutes apart. Manual checkpoints and imports preserve the current draft. Restoring first checkpoints the displaced state and checks the live editor again. A coalesced room save credits its last writer. Version history supports recovery. It does not attribute every keystroke.

See [room authority](server/rooms.ts) and [room load tests](ROOM-LOAD.md). Running independent writers for one room risks diverging state. Stop all room writers before switching to solo body saves, which invalidate the binary snapshot.

## Discussions and storage

Threads can cover a document, paragraph or selection. A comment keeps a quote and, when live, two Yjs relative positions. A mention is an explicit workspace recipient on a message. Access is checked again for the recipient inbox, the activity feed and every discussion read or mutation.

Current Markdown is portable after authorized decryption. The application encrypts hosted content with AES-256-GCM before writes, binds the column context as authenticated data and derives separate keyed digests for exact lookups. Queryable IDs and access metadata scope reads. Search decodes membership-filtered batches of 16 on the server and returns at most 20 matches. It may scan the workspace for each query. Production connections use TLS. The [encrypted column inventory](src/db/encryption.ts) and [offline upgrade](DEPLOYMENT.md#offline-encryption-upgrade) describe storage boundaries.

The optional built-in copyediting adapter applies deterministic substitutions to an explicitly selected passage. It makes no model calls. The reviewed proposal and its decision are distinct from the eventual editor save.

## GitHub data flow

The [GitHub guide](GITHUB-SYNC.md) describes the three workflows. All require separate repository authorization.

- **Manual** — An owner imports a Markdown file at a pinned commit. A transaction creates a document, its first version and an encrypted source mapping. The key combines workspace ID, stable repository ID, branch and exact path. Reimport compares drafts. [Publishing](src/lib/github/publish.ts) checks the reviewed content and branch head before creating a direct commit.
- **Automatic** — A folder stores a directory mapping and an encrypted grant after explicit consent. The [worker](server/github-sync.ts) waits 30 seconds between completed passes. [Reconciliation](src/lib/github/sync.ts) compares the hosted Markdown and GitHub content against a shared baseline. A bounded [three-way merge](src/lib/github/merge.ts) compares independent line and word changes against the last synced Git blob. Overlap or an unavailable base pauses that path for owner review. Applying a resolution rechecks access and revisions, retains both inputs in encrypted history and refreshes the live room. The next conditional publish uses the observed upstream version as its baseline. Missing counterparts remain separate. A durable first-publication record supports recovery after an uncertain commit response.
- **GitHub only** — The application proxies file operations with short-lived session grants. The browser holds pending edits in tab storage. This path creates no hosted document, room or version history. Independent imports and syncs for the same repository can still retain content.

GitHub receives ordinary Markdown. Repository access and workspace membership are independent. Importing shares the copy with the workspace. Enabling folder sync lets workspace editors publish through the owner’s grant.

For context, the [original architecture proposal](https://github.com/mkeresty/editora/blob/ebaf3084f2287e8ee66946a86823a842aa168fc1/ARCHITECTURE.md) records earlier design tradeoffs and speculative schema sketches.
