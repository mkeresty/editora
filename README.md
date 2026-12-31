# Editora

**Write Markdown together and keep it in GitHub.** Edit the same document in real time, comment on a passage and sync a folder of plain Markdown files in both directions. Push a change from your terminal and it appears in the open document.

[**Try the editor without signing up**](https://editora.sh/#demo) · [Create a workspace](https://editora.sh/sign-up) · [Run locally](#run-locally)

| [▶ Watch two writers edit together · 14s](https://editora.sh/demo/multiplayer.mp4) | [▶ Watch two-way GitHub sync · 22s](https://editora.sh/demo/github-sync.mp4) |
| :---: | :---: |
| [![Maya and Theo editing a Kyoto itinerary in two browser windows](public/demo/multiplayer.jpg)](https://editora.sh/demo/multiplayer.mp4) | [![A Git push adds the same line to the open itinerary in Editora](public/demo/github-sync.jpg)](https://editora.sh/demo/github-sync.mp4) |

The first clip shows two independent browser sessions. The second uses a real sandbox repository with the waits between syncs shortened.

## Try it in one tab

Open the [demo](https://editora.sh/#demo) while signed out. Edit one of three examples, switch to **Markdown** to see the source, then choose **Download Markdown** to keep your file. Drafts stay in this tab across reloads when session storage is available. **Reset** clears all three. Download your work before closing the tab or signing up.

## Write with a teammate

1. [Create an account](https://editora.sh/sign-up) with a sign-in provider or email and password. If you sign up with a password, verify your email before linking another sign-in method. Already using Google? Continue with Google. Use **Forgot password?** for password recovery.
2. Create a document or import a UTF-8 `.md` or `.markdown` file up to 512 KiB. Switch between formatted editing and Markdown source at any time.
3. Invite a teammate as an editor or viewer. Membership covers the whole workspace. For read-only access to a single saved document, use **Share → Create guest link**. Copying the regular document URL alone grants no access.

Watch your teammate’s selection as they type. Open **Comments** to discuss the whole document, choose **Current paragraph** with the cursor in a paragraph, or highlight a passage and select **Add comment**. Use **@ Mention** to notify a teammate. The bell beside your profile takes you to unread mentions and their threads.

| Shortcut | Action |
| --- | --- |
| **Cmd/Ctrl + K** | Open the quick menu. Try `:mi` for mentions, `:vh` for history or `:gf` to open a linked file on GitHub. |
| **Cmd/Ctrl + P** | Find a document. |
| **Cmd/Ctrl + /** | See the shortcuts available for your role and document. |

Use **Send feedback** in the workspace or type `:fb` in the quick menu. You can open an email draft or copy the address. No workspace or document details are attached.

## Choose how to save

| Workflow | Where edits go | When GitHub changes |
| --- | --- | --- |
| Workspace | A shared Editora document | Only when an owner reviews and approves a manual publish |
| Synced folder | Shared documents linked to a GitHub directory | Background sync commits edits and pulls in changes from GitHub |
| GitHub only | A draft in the current tab and a committed file in GitHub | On **Save to GitHub** or optional per-file autosave |

Owners can [connect multiple folders and repositories](GITHUB-SYNC.md#connect-a-folder) to one workspace. GitHub sign-in alone grants no repository access. With [automatic sync](GITHUB-SYNC.md#automatic-two-way-sync), everyone in the workspace can read the imported notes and editors’ changes go directly to the selected branch. Comments and live cursors stay in Editora. Editora merges independent changes automatically. When edits overlap, a workspace owner can [review both copies and resolve the conflict](GITHUB-SYNC.md#resolve-concurrent-edits) while other files keep syncing.

Hosted content uses server-managed encryption at rest and TLS in transit. The application can read authorized content. Identifiers, relationships, roles, timestamps and workflow flags remain queryable. GitHub stores ordinary Markdown under the repository’s access rules. For solo editing without a hosted document copy, use [GitHub only](GITHUB-SYNC.md#github-only) on an unsynced folder.

### Recover work

Save checkpoints to review attributed diffs or restore an earlier version in the live editor. Check the save indicator before closing a tab, especially after losing connectivity.

If you closed a tab showing **Draft on device**, reopen the document in the same browser and account. Choose **Review local draft** to copy the Markdown, restore a separate document (up to 512 KiB) or discard the draft. Device drafts expire after seven days.

## Run locally

Use Bun 1.4, Node.js 22 or newer and Docker with PostgreSQL 17. Start from a fresh checkout.

```bash
git clone https://github.com/mkeresty/editora.git
cd editora
bun install --frozen-lockfile
cp .env.example .env.local
docker compose up -d
```

Configure Neon Auth, the database and independent secrets using the [development guide](DEVELOPMENT.md). For an existing plaintext installation, read the [offline upgrade](DEPLOYMENT.md#offline-encryption-upgrade) before migrating.

```bash
bun run db:migrate
bun run collab
```

In a second terminal run `bun run dev` and visit [localhost](http://localhost:3000). The [isolated browser suite](DEVELOPMENT.md#verification) works without a hosted account.

## Project guides

- [Architecture and data flow](ARCHITECTURE.md)
- [Deployment, encryption and recovery](DEPLOYMENT.md)
- [Monitoring](MONITORING.md) and [room load tests](ROOM-LOAD.md)
- [Launch tracker](LAUNCH.md)

## License

Editora is licensed under the [MIT License](LICENSE).
