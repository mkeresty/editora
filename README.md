# Editora

[Editora](https://editora.sh) is a collaborative Markdown workspace. Write together in real time, discuss passages in context and keep a folder of plain Markdown files in GitHub.

## Try without signing up

Open [the homepage demo](https://editora.sh/#demo) while signed out. Edit any of three local examples, switch between formatted text and Markdown, or download the current file. Demo edits survive a reload in the same tab when session storage is available. Reset clears all three drafts. Download before leaving or creating an account. Demo notes do not transfer automatically to a workspace.

## Start a workspace

1. [Sign up](https://editora.sh/sign-up) with an identity provider or email and password. A new unverified password account opens the verification page. Request the email and complete the link or code before using another sign-in method with that address. If you already use Google, continue with Google. Use **Forgot password?** to recover a password.
2. Create a document or import a UTF-8 `.md` or `.markdown` file up to 512 KiB. Switch between formatted editing and Markdown source. Export Markdown at any time.
3. Invite a teammate as an editor or viewer. Membership covers the workspace. Copying a document URL does not grant access. For a read-only view of one saved document, use **Share → Create guest link**.

## Work together

- See other writers’ selections as they edit. Check the save indicator before closing a tab, especially after losing connectivity.
- Open **Comments** and type to discuss the whole document. To discuss a paragraph, click inside it and choose **Comments → Current paragraph**. For a specific passage, highlight the text and choose **Add comment**.
- Choose **@ Mention** in a comment or reply to notify one teammate. The bell beside your profile opens this workspace’s mentions. An unread dot signals new messages. Opening a mention takes you to its thread.
- Save checkpoints, review attributed diffs and restore a version through the live editor.
- If a tab closes after **Draft on device** appears, reopen the original document in the same browser and account. Select **Review local draft** to copy the Markdown, restore a separate workspace document (up to 512 KiB), or discard it. Device drafts expire after seven days. Keep unsaved tabs open until a save completes whenever possible.

Open the quick menu with **Cmd/Ctrl + K**. Search for an action or enter a command such as `:mi` for mentions, `:vh` for history or `:gf` to open a linked file on GitHub. Available actions depend on your role and the current document. Use **Cmd/Ctrl + P** to find a document and **Cmd/Ctrl + /** for the shortcut list.

## Choose how to save

| Workflow | Where edits go | When GitHub changes |
| --- | --- | --- |
| Workspace | Shared Editora document | Only after an owner reviews and approves a manual publish |
| Synced folder | Shared Editora documents and a GitHub directory | Background sync sends edits and brings in changes from GitHub |
| GitHub only | Draft in the current tab, committed file in GitHub | On **Save to GitHub** or optional per-file autosave |

Owners can connect several repositories or folders to one workspace. GitHub sign-in alone grants no repository access. Read the [GitHub guide](GITHUB-SYNC.md) before enabling automatic writes for a team.

Hosted content uses server-managed encryption at rest and TLS in transit. The application can read authorized content. Identifiers, relationships, roles, timestamps and workflow flags remain queryable. GitHub stores regular Markdown under the repository’s own access rules.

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
