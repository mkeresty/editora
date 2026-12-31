# Editora

Editora is a shared Markdown workspace for technical teams. The [Editorial.sh launch tracker](LAUNCH.md) records the audit, tickets, verification evidence and open release gates. The existing app and domain settings still use the Editora name.

## What works

- Invite editors or viewers, switch workspaces, organize documents in collections and search titles and content from the keyboard.
- Co-edit with live selections and presence. Reconnect after going offline and check when a change has reached PostgreSQL.
- Work in rich text or Markdown source. Import a UTF-8 `.md` or `.markdown` file up to 512 KiB and export Markdown.
- Discuss selected text, reply, resolve threads and mention a teammate. Review mentions and recent workspace activity.
- Request a copyedit for selected text and review the proposal together in Comments when the [optional adapter](DEPLOYMENT.md#optional-copyediting-adapter) is enabled.
- Save checkpoints, review attributed diffs and restore a version through the live editor.

Hosted content uses server-managed authenticated encryption at rest and TLS in transit. Authorized users and the application can read the content. Database identifiers, relationships, roles, times and workflow flags remain queryable. A copied document link requires membership.

An optional GitHub App lets owners import a repository file and compare it again later. Outbound publishing, live agent presence and document-only guest access are tracked separately. GitHub sign-in authenticates an account. It grants no repository publishing rights.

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
