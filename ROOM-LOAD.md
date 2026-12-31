# Multiplayer restart drill

Three consecutive local runs passed on 2026-12-30 using the room code at `9a2b4fe`, Node 26.7.0 and PostgreSQL 19.0 on macOS arm64. Each run started 48 simultaneous WebSocket clients in four documents, each with ten writers and two viewers. All 1,000 edits per run survived both room replacements. Each run recorded zero save errors.

## Reproduce

Start a disposable local PostgreSQL cluster that accepts connections from `postgres` to the `postgres` database and permits creating databases. From the repository root with dependencies installed, substitute its port below.

```sh
LOAD_PG_PORT=55442 node --import tsx scripts/room-load.ts
```

The script uses only loopback. It creates a random database, applies the repository migrations and generates a fresh encryption key and room secret. It drops its database before reporting success. Only the child processes it launches are stopped. No hosted credentials, real identities or external service are needed.

## Results

Each cell is elapsed wall time in milliseconds for the entire phase. The storage route handlers run in a local HTTP harness. The separate room process uses the application's default persistence debounce.

| Phase | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| First room startup, authentication, sync and presence | 349 | 261 | 270 |
| 400 initial edits through durable convergence | 2967 | 1386 | 1344 |
| 40 pending edits, crash and 160 offline edits | 164 | 163 | 165 |
| New room process, reconnect, merge and durable convergence | 1224 | 1220 | 1727 |
| 400 more edits through durable convergence | 1379 | 1381 | 1376 |
| Viewer write probes, second restart and verification with new clients | 351 | 358 | 359 |

- The first crash occurs after every viewer has received all 40 pending edits and while each writer still awaits a database acknowledgement. The drill terminates the process without a graceful flush.
- Each writer then adds four paragraphs offline. The harness connects new providers to the replacement process with the original in-memory Yjs documents and pending edit trackers. The browser suite separately exercises automatic reconnect.
- The drill verifies every expected paragraph exactly once, every client's Markdown and binary state against the database, encrypted storage envelopes, signed role enforcement, peer identities and durable save acknowledgements.
- Each viewer attempts a mutation and then sends an awareness flag on the same connection. Every writer must receive both viewer flags for its room and none of the mutations. The final restart discards all client documents and checks a cold load from storage.

## Deployment implications

This is a reproducible recovery check for a single process with small documents. It does not establish a hosted user limit or measure browser rendering, cross-region latency, a long outage, or the time needed to provision a new instance. The first recovery requires the clients to retain their unsaved work.

Before increasing traffic, repeat a sustained workload on isolated hosted staging with realistic document sizes. Record memory, CPU, event-loop delay, save latency, dropped connections and restart time. Retain one authoritative process per document. If load requires multiple processes, route by document ID and fence the previous owner before a replacement can accept writes. Repeat the restart drill during handoff and verify the former owner cannot commit stale edits.
