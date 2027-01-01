# Restarting a busy collaboration service

The January 1, 2027 local staging rehearsal used the production Next.js build from `5a3baf8`, the actual room server, PostgreSQL 19.0 and Node 26.7.0 on macOS arm64. All traffic stayed on loopback. Each run used its own database and encryption key.

## Reproduce

In a clean checkout with dependencies installed, start a disposable PostgreSQL cluster on loopback. The `postgres` role must be able to create databases. Substitute its port below.

```sh
bun run build
LOAD_PG_PORT=55584 LOAD_STAGING=1 node --import tsx scripts/room-load.ts
LOAD_PG_PORT=55584 LOAD_STAGING=1 LOAD_SAVE_FAULT=1 node --import tsx scripts/room-load.ts
```

The driver creates and migrates a randomly named database, starts the compiled storage routes and room service in separate processes, and drops its database on exit. The room receives a fresh shared secret. Only the driver and local storage process need the database URL and encryption key. The driver terminates only its own child processes. Omitting `LOAD_STAGING` and `LOAD_SAVE_FAULT` runs the [original smaller drill](ROOM-LOAD.md).

## What must pass

- Forty writers and eight read-only viewers open four documents of 32,279 bytes each. Each group checks its signed permissions and the identities of every peer.
- Four waves of 400 edits reach durable storage. The next 40 reach every viewer while every writer is still waiting for an acknowledgement. The driver sends SIGKILL and waits until all clients have lost sync.
- Writers make 160 more edits offline. The replacement listens on the same loopback port. All 48 providers must reconnect automatically and converge before four more waves of 400 edits.
- Viewer mutations must stay local. A second SIGKILL discards the room, and new clients reopen from storage. Every expected paragraph must occur exactly once. Every client's Markdown and binary Yjs snapshot must match the encrypted database records.
- In the fault run a local wrapper returns one 503 for the first save after seeding. All ten affected writers must retain their pending changes, one redacted `room_save_failed` event with reason `unavailable` must reach the log stream, and the authenticated storage health route must still return 200. Automatic retry must persist all changes. The final ten `saveErrors` count writer notifications from this single failed request.

## Results

| Observation | Normal | One save failure |
| --- | ---: | ---: |
| Edits verified after cold reopen | 3,400 | 3,400 |
| Successful save requests | 40 | 40 |
| Unexpected disconnects | 0 | 0 |
| Replacement startup through durable convergence | 9.530 s | 4.137 s |
| Viewer probes, second restart and cold verification | 0.986 s | 1.144 s |
| Successful save HTTP handler p95 | 55 ms | 36 ms |
| Maximum sampled room process RSS | 222 MiB | 194 MiB |
| Maximum sampled event loop delay | 82 ms | 70 ms |
| Sampled CPU time for each room process, in order | 985 / 1,135 / 682 ms | 945 / 1,089 / 633 ms |

The failed-save run took 5.067 s from receipt of the log event and all ten writer notifications to verification of durable recovery. Readiness alone would have missed this incident. Route the room log to an operator and verify receipt separately.

The save timer starts at the local HTTP handler and excludes the room's debounce and network transit. Resource samples arrive every 200 ms and may miss short peaks. Automatic provider retry uses jitter, so recovery time varies. The room clients use signed synthetic tickets. They do not exercise interactive login or browser retry scheduling. The separate [two-writer Chromium check](e2e/room.restart.ts) passed on the same revision in 18.2 seconds with fixture authentication and isolated ports. Both browser contexts reconnected after editing offline and reopened the same merged text after a second process replacement. The original 1,000-edit drill also passed.

Run the browser check in a separate process with a migrated, disposable local test database and the fixture ports free.

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55584/ops_browser E2E_RESTART=1 bunx playwright test e2e/room.restart.ts --workers=1
```

These results do not establish hosted capacity, cross-region performance, managed database recovery or external alert delivery. Repeat on an isolated hosted deployment before promising a capacity limit. Keep production workloads out of fault tests.
