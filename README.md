# Editora

Editora is a shared Markdown workspace for technical teams. The [Editorial.sh launch tracker](LAUNCH.md) records the audit, tickets, verification evidence and open release gates. The existing app and domain settings still use the Editora name.

## Try without signing up

Open [the homepage demo](https://editora.sh/#demo) while signed out. Edit any of three local examples, switch between formatted text and Markdown, or download the current file. Demo edits survive a reload in the same tab when session storage is available. Reset clears all three drafts. Download before leaving or creating an account. Demo notes do not transfer automatically to a workspace.

## What works

- Invite editors or viewers, switch workspaces, organize documents in collections and search titles and content from the keyboard.
- Co-edit with live selections and presence. Reconnect after going offline and check when a change has reached PostgreSQL.
- If a tab closes after **Draft on device** appears, reopen the original document in the same browser and account. Select **Review local draft** to copy the Markdown, restore a separate workspace document (up to 512 KiB), or discard it. Device drafts expire after seven days. Keep unsaved tabs open until a save completes whenever possible.
- Choose **Forgot password?** on the sign-in page to request a reset code.
- Work in rich text or Markdown source. Import a UTF-8 `.md` or `.markdown` file up to 512 KiB and export Markdown.
- Open **Comments** and type to discuss the whole document. To discuss a paragraph, click inside it and choose **Comments → Current paragraph**. For a specific passage, highlight the text and choose **Add comment**.
- Choose **@ Mention** in a comment or reply to notify one teammate. The bell beside your profile opens this workspace’s mentions. An unread dot signals new messages. Opening a mention takes you to its thread.
- Share one document with a guest using **Share → Create guest link**. The guest sees saved Markdown without workspace navigation or editing privileges.
- Request a copyedit for selected text and review the proposal together in Comments when the [optional adapter](DEPLOYMENT.md#optional-copyediting-adapter) is enabled.
- Save checkpoints, review attributed diffs and restore a version through the live editor.

Hosted content uses server-managed authenticated encryption at rest and TLS in transit. Authorized users and the application can read the content. Database identifiers, relationships, roles, times and workflow flags remain queryable. A copied document link requires membership.

## GitHub only

Choose **Import from GitHub → GitHub only** to edit an existing Markdown file without creating an Editora document. Install Reader and Publisher on the selected repository, then connect each in this tab. Enter the repository, branch and optional folder. Choose **Browse files** and open a file. **Save to GitHub** commits immediately. **Autosave to GitHub** is off by default for each file. When enabled it commits after three seconds without typing and checks for updates every 30 seconds while the file is visible and clean.

Editora retains your account and workspace and processes file contents temporarily over TLS. This mode uses encrypted browser cookies for reader access (up to 30 minutes) and publishing (up to 10 minutes). Unsent edits use this tab’s session storage. Reopen the same file in the same tab after reauthorization to recover edits. Download a draft before closing the tab or discarding a conflict. GitHub stores committed history. Existing imports and background syncs are independent, so choose an unsynced folder to avoid a hosted copy. For shared editing, comments and workspace search, use a hosted workspace instead.

## GitHub folders

As a workspace owner, open **GitHub** in the workspace menu. Choose **Install reader** and select the repositories you want to use. For two-way sync, also choose **Install publisher** on the same repositories. An organization may require approval. Return to Editora and choose **Connect GitHub → Connect folder**. Give the collection a name, choose an authorized repository and branch, and enter the directory relative to the root (or leave it blank for the whole repository). Each workspace can have several connections, including different repositories and branches. Use separate workspaces when the audience differs.

**Automatic two-way sync** requires write access to the selected branch. After **Connect and browse**, select **Allow automatic two-way sync** and **Authorize automatic sync** once. The publisher App needs write access. Every eligible Markdown file in the selected directory tree becomes a workspace note. Everyone who can edit the collection can publish changes through the owner's grant. New nonempty notes in that collection get a filename from their title. Later title changes keep the original path. Save private drafts outside the collection.

Open **Browse GitHub** to check sync status, see paths needing review or **Stop sync**. Closing the browser and ending the GitHub browser session leave automatic sync running. Deleting a file or note never deletes its counterpart automatically. When both copies changed, sync leaves both intact. Compare them and make their Markdown identical to resume that path.

**Manual import** remains available. **Connect and browse** lists eligible Markdown files, including subfolders. Choose up to ten at once and click **Add selected notes**. Everyone in the workspace can read the selected copies. Editors can collaborate without GitHub accounts. Revisit **Browse GitHub** in the collection menu to open a linked note, compare changes, or add more files. With the publisher connected and an unlinked note available, **Publish to folder** fills in the destination. Disconnecting removes the folder connection and keeps the collection, notes and individual file links.

An optional read-only GitHub App lets workspace owners import and compare an existing Markdown file. A second App permits an explicitly reviewed direct commit. In the workspace menu choose **GitHub**, connect the reader and publisher, then choose **Publish new file**. Select an unlinked note, enter the repository and a path such as `notes/weekly/update.md`, and optionally choose an existing branch. Preview and approve the saved file. Each note links to one repository, branch and path. Several notes can share a repository, and one workspace can use multiple authorized repositories. Use **Import existing** to compare a linked path and publish a later update. For hosted notes outside synchronized folders, autosave writes only to Editora. Only the saved Markdown body goes into the linked file. Image references stay in the Markdown. Attachments, separate titles, comments, workspace settings and live editing data stay out of the commit. GitHub sign-in alone grants no repository rights. [Sync options](GITHUB-SYNC.md) describes the pilot and alternatives. See the [GitHub setup](DEPLOYMENT.md#optional-github-app) for scope and revocation.

The optional copyeditor shares its selection and active status with document peers. The built-in adapter applies English proofreading rules. A reviewer decides whether to apply each suggestion.

## Run locally

Use Bun 1.4, Node 22 or newer and PostgreSQL 17. The app uses Next.js App Router, React, shadcn/ui, Drizzle, Neon Auth, Tiptap, Yjs and a separate Hocuspocus process.

```bash
bun install --frozen-lockfile
cp .env.example .env.local
# Configure the local database, Neon Auth and three independent secrets.
docker compose up -d
bun run db:migrate
bun run collab
```

In a second terminal run `bun run dev` and visit [localhost](http://localhost:3000). For a populated database, follow the [offline encryption upgrade](DEPLOYMENT.md#offline-encryption-upgrade) before starting either service.

The [development guide](DEVELOPMENT.md) includes an isolated browser suite that needs no hosted account. See the [deployment runbook](DEPLOYMENT.md) for monitoring, rollout, rotation and recovery and the [architecture notes](ARCHITECTURE.md) for design decisions.
