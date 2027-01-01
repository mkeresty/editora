# GitHub files in Editora

Use a **synced folder** for ongoing team editing, **manual import and publish** for reviewed commits or **GitHub only** to edit a file without creating a hosted document. The owner can connect multiple folders across repositories and branches. Each hosted document can link to one destination.

## Connect a folder

As a workspace owner, open **GitHub** in the workspace menu. Choose **Install reader** and select the repositories you want to use. For two-way sync, also choose **Install publisher** on the same repositories. An organization may require approval. Return to Editora and choose **Connect GitHub → Connect folder**. Give the collection a name, choose an authorized repository and branch, and enter the directory relative to the root (or leave it blank for the whole repository). Each workspace can have several connections, including different repositories and branches. Use separate workspaces when the audience differs.

Installation gives the Apps repository permissions. Connecting authorizes your Editora session. Signing in with GitHub alone does neither. If you want only the browser editor, skip the folder connection and follow [GitHub only](#github-only).

Use fewer than 500 regular, non-executable UTF-8 Markdown files of up to 512 KiB each. Files in nested directories appear in one collection. A linked note’s **Open file on GitHub** action takes you to the source.

## Automatic two-way sync

**Automatic two-way sync** requires write access to the selected branch. After **Connect and browse**, select **Allow automatic two-way sync** and **Authorize automatic sync** once. The publisher App needs write access. Every eligible Markdown file in the selected directory tree becomes a workspace note. Everyone who can edit the collection can publish changes through the owner's grant. New nonempty notes in that collection get a filename from their title. Later title changes keep the original path. Save private drafts outside the collection.

The worker waits for five seconds of quiet before publishing. A pass can read up to ten changed files and send up to ten notes. The worker schedules its next pass 30 seconds after the previous one ends. Large changes can take multiple passes. A change on one side travels to the unchanged side. Matching content advances the shared baseline. A conditional commit checks the current branch head before writing.

Open **Browse GitHub** to check sync status, see paths needing review or **Stop sync**. Closing the browser and ending the GitHub browser session leave automatic sync running. Deleting a file or note never deletes its counterpart automatically.

### Resolve concurrent edits

Editora compares both copies with the last synced Markdown. It can merge independent changes, including edits to different words in the same paragraph. For example, changing the meeting place in Editora and the day on GitHub can update both in the open note. The worker publishes the result on a later pass if it differs from GitHub.

Before combining concurrent edits, Editora checks Markdown footnotes and reference definitions. If two writers introduce `[^3]` in different paragraphs, review the sources and give distinct notes separate labels, such as `[^3]` and `[^4]`. Update both the citations and definitions. Repeated citations of an existing unchanged footnote are allowed. Review can also flag duplicate link definitions or a changed target used by a new reference. The check runs on automatic merges. You decide what to keep in a manual resolution.

Editora also checks whether an edit would move into or out of a fenced code block or block HTML comment. For example, a missing closing fence can turn a collaborator’s new paragraph into code. Same-document links like `[Setup](#setup)` can need review when a heading is renamed or a new duplicate heading changes its destination. Review the indicated line or fragment in both versions. These checks do not validate links across files or custom HTML anchors.

When edits overlap, the common version is unavailable or the comparison is too complex, that file pauses. Other files keep syncing. A workspace owner can open **Browse GitHub → Needs review → Review conflict**, compare the highlighted changes, then choose **Use Editora** or **Use GitHub** or edit **Resolved Markdown** directly. Check the whole file before selecting **Apply resolution**. If either copy has changed since review, reload the versions and check the draft again.

Editora saves both inputs in encrypted document history when it merges or applies a resolution. GitHub receives the final Markdown through the usual branch check. Missing files and path collisions require separate attention.

## Manual mode

**Manual import** remains available. **Connect and browse** lists eligible Markdown files, including subfolders. Choose up to ten at once and click **Add selected notes**. Everyone in the workspace can read the selected copies. Editors can collaborate without GitHub accounts. Revisit **Browse GitHub** in the collection menu to open a linked note, compare changes, or add more files. With the publisher connected and an unlinked note available, **Publish to folder** fills in the destination. Disconnecting removes the folder connection and keeps the collection, notes and individual file links.

For a new path, connect the publisher, choose **Publish new file**, select an unlinked note and enter a path such as `notes/weekly/update.md` on an existing branch. Review the saved diff and approve a direct commit. If the branch moves or the review expires, preview it again. Use **Import existing** to compare a linked file and publish a later update. Outside synced folders, workspace autosaves leave GitHub unchanged.

## GitHub only

Choose **GitHub → GitHub only** to edit an existing Markdown file without creating an Editora document. Install Reader and Publisher on the selected repository, then connect each in this tab. Enter the repository, branch and optional folder. Choose **Browse files** and open a file. **Save to GitHub** commits immediately. **Autosave to GitHub** is off by default for each file. When enabled it commits after three seconds without typing and checks for updates every 30 seconds while the file is visible and clean.

Editora retains your account and workspace and processes file contents temporarily over TLS. This mode uses encrypted browser cookies for reader access (up to 30 minutes) and publishing (up to 10 minutes). Unsent edits use this tab’s session storage. Reopen the same file in the same tab after reauthorization to recover edits. Download a draft before closing the tab or discarding a conflict. GitHub stores committed history. Existing imports and background syncs are independent, so choose an unsynced folder to avoid a hosted copy. For shared editing, comments and workspace search, use a hosted workspace instead.

## What goes into Git

Only the saved Markdown body goes into the file. Image references stay in the Markdown. Editora does not upload the image files, attachments, separate document titles, comments, workspace settings or live editing state. Anyone with repository access can read the committed Markdown and its history according to GitHub permissions.

See [GitHub App configuration](DEPLOYMENT.md#optional-github-app) and [sync operations](DEPLOYMENT.md#automatic-folder-sync) for deployment, scope and revocation.

The [original sync research](https://github.com/mkeresty/editora/blob/ebaf3084f2287e8ee66946a86823a842aa168fc1/GITHUB-SYNC.md#original-research-and-alternatives) compares other approaches, including draft branches and pull requests. Editora currently commits directly to the selected branch.
