# GitHub sync options for Editora

Automatic publishing is off by default. Workspace owners install the reader and publisher on selected repositories, then authorize sync separately for each connected folder. The self-service rollout uses the same GitHub permission checks as the original sandbox.

## Automatic two-way sync

The worker compares local Markdown, the linked Git blob and the current branch snapshot. A one-sided change travels to the unchanged side. Matching content advances the baseline. Divergent versions and missing counterparts require review. A conditional commit checks the current branch head, and a durable first-publication record recovers uncertain commit responses. The worker waits for five seconds of quiet before sending changes. Each pass reads up to ten changed files and sends up to ten notes in a batch. Use fewer than 500 regular, non-executable UTF-8 Markdown files of up to 512 KiB each. Nested paths appear as notes in one collection. There is no automatic rename or deletion. See [operations](DEPLOYMENT.md#automatic-folder-sync).

## Manual mode

An owner can connect several directories across repositories and choose multiple Markdown files to edit in a workspace. Folder refresh lists available paths and opens existing links without overwriting local drafts. An owner can import an existing Markdown file or explicitly publish a saved note to a new path on an existing branch. Each note has at most one linked destination. A workspace can use multiple authorized repositories. Editora stores an encrypted working copy and source mapping. Writers collaborate through Yjs. The room saves Markdown and Yjs state together. Neither typing nor closing a tab calls GitHub. Importing the same path again compares both versions. The owner connects a separate publisher, reviews the saved diff and approves a direct commit. An unrelated change to the branch also invalidates that review. See [publication code](src/lib/github/publish.ts) and [deployment notes](DEPLOYMENT.md#optional-github-app).

## Original research and alternatives

| Mode | Behavior | Best use | Main risk |
| --- | --- | --- | --- |
| Reviewed publishing | Owner approves each diff, as today | Public repositories and sensitive drafts | People forget to publish |
| Automatic checkpoints | Commit saved Markdown to the chosen branch after a quiet period | Personal notes or a trusted shared repository | Every editor can contribute content to Git history |
| Draft branch and pull request | Batch changes on one branch and update one open PR | Protected branches and editorial review | Drafts are already visible to repository readers before merge |
| Two-way sync | Push checkpoints and ingest changes from GitHub | People editing the same files in Editora and a local checkout | Conflicting edits, renames and Markdown normalization require review |

[Obsidian Git](https://publish.obsidian.md/git-doc/Features) offers timed and idle commits. [HackMD](https://hackmd.io/s/link-with-github) exposes outside changes and reviewed pulls. [GitBook](https://gitbook.com/docs/guides/editing-and-publishing-documentation/import-or-migrate-your-content-to-gitbook-with-git-sync) asks which side supplies the initial content before syncing both ways.

## Recommended first version

Keep reviewed publishing as the default. Offer **Auto-commit** per linked file, explicitly enabled by a workspace owner who can write to the target. Show the exact repository, branch, path and visibility, including a warning that any workspace editor's Markdown can enter Git history. Require renewed consent for a visibility change, new target or transfer. Keep unlinked notes, local recovery copies, comments, mentions, history, attribution data and Yjs state out of Git. Show **Saved in Editora** separately from **GitHub pending**, **Synced**, **Review changes** or **Disconnected**. Offer Sync now, Pause and Disconnect.

Start with a proposed two minutes of inactivity and a fifteen-minute maximum delay during continuous editing. A single background worker should combine changes by repository and branch. This works with the browser closed once Editora has acknowledged the save. Explicit sync can skip the delay. Never commit on each keystroke.

### Transport and authorization

- Reuse GitHub's [GraphQL commit mutation](https://docs.github.com/en/graphql/reference/commits). It can batch Markdown files in a commit and enforce the expected branch head atomically. The [REST Contents API](https://docs.github.com/en/rest/repos/contents) is simpler for a single file but generates separate commits for separate writes. A Git checkout provides native merge tooling but adds disk isolation, cleanup and concurrency work on serverless hosts. An [open pull request](https://docs.github.com/en/rest/pulls/pulls) is a review option on top of a branch.
- The current browser grants expire and are deliberately tied to a session. For unattended work use a separately authorized [GitHub App installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) restricted to the selected repository and minimum permissions. Tokens expire after an hour. Keep signing credentials server-side. Installation access alone cannot prove the enabling user has write rights. Check the user's authority at setup and revalidate it for subsequent work. Enforce allowed paths in Editora. Pause on revoked access or branch protection, never bypass it.
- In the same database transaction as each durable Markdown revision, enqueue or update one job per linked document. Persist version references and encrypted metadata. Lease work, serialize writes per target and avoid holding an editing lock over a network call. Recheck authorization, destination, latest revision and policy before publishing. Record the exact version sent. Keep later saves pending. On an ambiguous response, read the remote blob and history before retrying. Honor [rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) and back off.

### Outside edits

Keep the exact encrypted common base for three-way comparisons, including the imported bytes before rich-editor normalization. Verify [webhook signatures and delivery IDs](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks), queue work promptly, and read the authoritative branch state. Reconcile on open and occasionally in the background because [failed deliveries can be missed](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries). Compare actual content before writing to prevent feedback loops.

| Compared with the last common version | Decision |
| --- | --- |
| Both copies identical | Record the matched version without a commit |
| Only Editora changed | Commit if enabled. If an unrelated file moved the branch, reread the target and use the fresh head only when it still matches the base |
| Only GitHub changed | Initially offer Review and pull. Save a recovery version and apply through the authoritative room after checking for new edits |
| Both changed differently | Pause and show a three-way diff. Preserve both copies until someone approves a resolution |
| Remote file deleted, renamed, missing or no longer readable | Pause and require relinking or renewed authorization. Never recreate it silently |

## Proposed implementation tickets

| Ticket | Depends on | Acceptance |
| --- | --- | --- |
| SYNC-1 Owner controls | GIT-2 | Default off. Show destination and audience before opt-in. Prove unauthorized users cannot start a job and disconnect blocks queued writes |
| SYNC-2 Outbound worker | SYNC-1 | Concurrent writers yield one delayed commit for a burst. Later edits stay queued. Restart, stale head, rate limit and lost-response tests show no lost work or duplicate commits |
| SYNC-3 Change detection | SYNC-2 | Verify signed pushes, duplicate delivery, missed events, unrelated commits, renames, access loss and feedback suppression |
| SYNC-4 Reviewed pull | SYNC-3, MP-2, HIST-2 | Two active writers converge on an accepted change, retain a recovery version and can never overwrite a newer peer edit with a stale approval |
| SYNC-5 Optional PR | SYNC-2 | Update one review branch and PR per target, respect protected branches and handle merge or closure without reopening a rejected change |
