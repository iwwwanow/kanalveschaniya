# AGENTS.md

Guidance for coding agents working in this repository.

## Playbook

- **Playbook:** [`iwwwanow/architecture`](https://github.com/iwwwanow/architecture) `v1.3.1`.
- **Profile:** `service`.
- **Deviations:**
  - `arch-nam-02`/`arch-tst-04` — unit tests of five use cases raise a real SQLite and real adapters
    (`src/application/use-cases/*.use-case.test.ts`, `tests/harness.ts`); reason: the scenarios were
    covered before port fakes existed, and the stage rules live in the repository SQL; recorded
    2026-12-07; removed after the five tests move to fakes and the query-level rules
    (`requeueByBlockReason`, `findStuck*`) are covered in `tests/repositories.test.ts`.
  - `arch-rel-05` — no timeouts on `Bun.spawn` (yt-dlp) and `fetch` (upload), and Bot API errors are
    not classified permanent/transient (`yt-dlp.adapter.ts:173`,
    `shared/telegram-send-media.helper.ts:46,53`); reason: per-call budgets are not chosen yet;
    recorded 2026-12-07; removed after explicit limits per call and the permanent/transient mapping.
    Context — `docs/backlog/2026-12-07_architecture-audit.md`.

## Project Overview

Telegram bot that downloads music/video via yt-dlp and caches tracks in a private Telegram channel to avoid re-downloading.

**Two channels:**
- Bot — accepts links from users, queues downloads, forwards results
- Private channel — stores all downloaded files; bot forwards from there

## Stack

- **Runtime**: Bun (TypeScript, no compilation step)
- **Bot**: Telegraf
- **DB**: SQLite via `bun:sqlite` + Drizzle ORM (`drizzle-orm/bun-sqlite`), files `data/app.db` and `data/telegram.db`
- **Downloader**: yt-dlp via `Bun.spawn` (no wrapper library)
- **Config**: zod schema, `loadConfig(env)` in `src/config.ts`
- **Colors/logging**: chalk

## Running

```bash
bun run dev      # watch mode
bun run start    # production
bun run typecheck
bun test         # unit tests next to code + integration in tests/
```

**Required on host**: `yt-dlp`, `ffmpeg`

## Architecture

Clean architecture: dependencies point inward — `infrastructure → application → domain`. Diagrams:
`docs/diagrams/core.d2` (layers and ports), `core.infrastructure.ports.d2` (which infra implements which port)
and `core.infrastructure.telegram.d2` (where Telegram plugs in). One diagram = one question, ≤ ~12 nodes.
Types/ports live in the code — read it directly, it's the source of truth.

```
src/
├── domain/               # no dependencies: Resource, QueueItem/QueueStatus, BlockReason, backoff
├── application/
│   ├── ports/            # outbound contracts: downloader, notifier, resource stores/delivery,
│   │                     # staged file, clock, logger
│   ├── repositories/     # domain state contracts: queue, resource, error log; telegram reply-refs
│   │                     # and users (needed by both presentation and the outgoing adapters)
│   ├── use-cases/        # one class per scenario, single public execute()
│   ├── shared/           # pure helpers (*.util.ts), including the message contract
│   └── index.ts          # layer barrel
├── infrastructure/
│   ├── presentation/     # incoming adapters: transport/telegram.transport.ts (connection
│   │                     # lifecycle), handlers/*.handler.ts (event → use case), utils/
│   ├── adapters/         # yt-dlp, telegram-notifier, telegram-channel-cache, fs-cache,
│   │                     # staged-file, system-clock, console-logger (outbound)
│   ├── repositories/     # sqlite implementations; telegram-resource-refs.store.ts stays here —
│   │                     # it is the channel cache's own store, nobody outside that adapter sees it
│   ├── db/               # app.db.ts / telegram.db.ts, schema/*.schema.ts, utils/schema.util.ts
│   ├── workers/          # queue-poller.worker.ts: download and delivery pools
│   ├── localization/     # ru.localization.json + t.localization.ts (all outer sub-areas read it)
│   ├── shared/           # helpers that implement no port (redact, token patterns, sendMedia)
│   └── index.ts          # layer barrel
├── composition/          # infrastructure.module.ts → application.module.ts →
│                         # presentation.module.ts, root.module.ts (composeApp), index.ts
├── config.ts             # the only process.env reader: zod schema → AppConfig
└── entrypoints/
    └── main.ts           # loadConfig → composeApp → lifecycle (workers, health, bot, signals)
```

Composition modules pick the concrete implementations and are the only place that constructs them
(`arch-bnd-05`); use cases receive their dependencies through the constructor and never build adapters.
`entrypoints/main.ts` owns lifecycle and exit codes.

`infrastructure` is the outer contour: `presentation` (incoming adapters), `adapters` (outgoing),
`workers` (drivers that call use cases), `localization` and `shared` are sibling sub-areas. `presentation`
calls `application`; `telegram-notifier`/`telegram-channel-cache` implement ports and do not know use
cases. Same technology, different roles (`arch-bnd-06`).

## Database

Two SQLite files in `DATA_DIR` (default `./data`), WAL mode:
- `app.db` — `queue`, `resource`, `error_log`
- `telegram.db` — `telegram_reply_refs`, `telegram_resource_refs`, `users`

Schema = Drizzle tables in `src/infrastructure/db/schema/*.schema.ts`, migrations = SQL files in `drizzle/app/` and
`drizzle/telegram/` (shipped in the Docker image), applied on startup by `migrate()` in `openAppDb`/`openTelegramDb`
(journal table `__drizzle_migrations`). The `0000_baseline` migrations are `CREATE TABLE IF NOT EXISTS`, so they are a
no-op on databases that predate Drizzle.

The resource id column is `resource_id` everywhere (`queue`, `resource`, `telegram_resource_refs`). Databases
created before 2026-09 (`track_id`, `telegram_track_refs`) are converted on startup by the idempotent
`renameColumnIfExists`/`renameTableIfExists` in `src/infrastructure/db/utils/schema.util.ts`, called from
`openAppDb`/`openTelegramDb` before the Drizzle migrations. Not backward compatible: an older
image can't read a converted database — back up `DATA_DIR` before deploying.

**queue.status values** (`QueueStatus` in `domain/queue.ts`): `pending` → `processing` → `downloaded` → `delivering` → `done`
(or `failed`). A job has two stages with their own in-flight state and retry counter: *download* (`retries`, `retry_after`)
ends with the file staged on disk (`queue.file_path`, status `downloaded`); *delivery* (`deliver_retries`,
`deliver_retry_after`) sends it. A failing delivery is retried without downloading again. If the staged file is gone
(a restart clears the temp dir) the job goes back to `pending`, spending one download attempt.

**queue.block_reason** (`BlockReason` in `domain/block-reason.ts`) — why a job was permanently stopped:
`geo` (geo-restricted), `drm`, `too_large` (over the 50MB Bot API limit), `too_long` (audio whose duration alone can't fit the limit, refused before downloading), `crashed_repeatedly` (the
process died mid-download MAX_RETRIES times). Such jobs are `failed` with the reason set.
- With `PROXY` configured, on startup all jobs with `block_reason = 'geo'` are requeued to `pending`, staggered
  30s apart (`RequeueBlockedJobsUseCase` in `main.ts`).
- `processing` jobs from a crashed run are recovered on startup by `RecoverStuckJobsUseCase`: the crash counts as an
  attempt; after `MAX_RETRIES` the job becomes `failed` / `crashed_repeatedly` and the user is notified.
- `retry_after` — unix timestamp, job won't be claimed before this time (exponential backoff: 30s → 60s → 120s).

**Changing the schema**: edit the table in `src/infrastructure/db/schema/{app,telegram}.schema.ts`, run `bun run db:generate`
(drizzle-kit writes the next SQL file into `drizzle/app` or `drizzle/telegram`), review it, commit schema + SQL + the
`meta/` snapshot together. Repositories (`infrastructure/repositories/`) are the only place that queries the tables; SQL the
query builder can't express (`UPDATE … FROM` with a window function in `requeueByBlockReason`) stays raw via `sql`.

**error_log** — every failed attempt is written here (`ErrorLogRepository`) with job_id, url, error, timestamp.
The `queue.error` field only keeps the last error.

## Worker

- Two pools started by `startQueuePollers`: `WORKER_CONCURRENCY` download workers (default 3, claim `pending`) and
  `DELIVER_CONCURRENCY` delivery workers (default 1, claim `downloaded`)
- Each worker gets its own log tag (`worker #N`), colored by tag
- Double `while(true)`: outer catches unexpected crashes and restarts after 5s, inner is the job loop
- Retry logic: max 3 attempts per stage, exponential backoff between retries
- Permanent failures (no retry): HTTP 404, geo restriction, DRM, over 50MB — the job goes to `failed`, the
  user is notified (`NotifierPort`)

## Logging and secrets

Every Bot API url contains the token, and Bun's fetch errors keep the full url in their `path` field, so a
raw error print leaks it (it happened on 2026-09-23 — see `docs/diary/2026-09-26_token-in-logs-and-polling-crash.md`).
Therefore:

- The logger is a port (`application/ports/logger.port.ts`) with one implementation,
  `infrastructure/adapters/console-logger.adapter.ts`. Layers receive it through the constructor or as an
  `execute()` parameter (`Logger`, `child(tag)`), never by importing a global module.
- Redaction happens where text is written, not where it is produced: the logger masks every line, the sqlite
  repositories mask the error text they persist (`queue.error`, `error_log.error`). `application` knows nothing
  about secrets; `errorMessage()` only formats. The registry and the shapes live in
  `infrastructure/shared/redact.helper.ts` and `telegram-token.helper.ts`, registered by
  `composeApp()` before the first line is written.
- `entrypoints/main.ts` installs `unhandledRejection` / `uncaughtException` handlers (after
  `composeApp`, which owns the logger) so nothing is printed by Bun's own (unredacted) handler. A
  rejection is logged and survived; an uncaught exception is logged and exits 1.
- Never `console.log` an error object directly — use the logger.
- `startBot` (`infrastructure/presentation/transport/telegram.transport.ts`) restarts long polling in-process: telegraf only retries
  getUpdates errors named `FetchError`, and Bun's native fetch (which also shims `node-fetch`) throws plain
  `Error` with `code: "ECONNRESET"`, which used to kill the process. `bot.catch` keeps a failing handler from
  tearing polling down.

## Bot texts

Every user-facing text lives in `src/infrastructure/localization/ru.localization.json` (one file per locale, flat
keys, e.g. `message.queued`, `failure.geo`); code reads them through `t(key, params)` (`localization/t.localization.ts`).
Edit the JSON freely: a text may use `{placeholders}` from the list in `TEXT_PARAMS` in
`application/shared/notification.util.ts` — fewer than listed is fine, unknown ones fail `assertTextsValid()` on startup.
Adding a text = a key in the JSON + an entry in `TEXT_PARAMS`; removing a key still used in code fails `tsc`.
`localization/t.localization.test.ts` checks the file.

## Downloader

- Audio → mp3 (yt-dlp `-x --audio-format mp3 --audio-quality 0`)
- Video → mp4 (`--merge-output-format mp4`)
- Format detection: `vcodec != null && vcodec != 'none'` → video, otherwise audio
- Playlists: `--flat-playlist -J` to get entries, then each track queued separately
- Flat-playlist entries have `url` field, not `webpage_url` — both handled in `parseMeta`
- Files > 50MB are rejected (Telegram Bot API limit): job `failed` with `block_reason = too_large`, user notified

## Env vars

All read once by `loadConfig(env)` in `src/config.ts` (zod schema); a missing or malformed value fails the boot.

| Var | Required | Description |
|-----|----------|-------------|
| `BOT_TOKEN` | yes | Telegram bot token |
| `CHANNEL_ID` | yes | Private channel ID (e.g. `-1001234567890`) |
| `PROXY` | no | socks5 proxy (e.g. `socks5://localhost:9090`) |
| `WORKER_CONCURRENCY` | no | Number of parallel download workers (default 3) |
| `DELIVER_CONCURRENCY` | no | Number of parallel delivery workers (default 1) |
| `CONTENT_DIR` | no | Directory for permanent mp3/mp4 storage (default `./content`) |
| `CACHE_TO_CHANNEL` | no | Upload/cache tracks in the private channel (default `true`; `false` sends directly to the user, no dedup) |
| `SAVE_TO_CONTENT_DIR` | no | Save a permanent local copy to `CONTENT_DIR` (default `true`; `false` deletes the temp file after sending) |
| `TMP_DIR` | no | Temp dir for downloads (default `/tmp/ytdlp`) |
| `DATA_DIR` | no | Directory for `app.db` + `telegram.db` (default `./data`) |
| `HEALTH_PORT` | no | Port of the `/healthz` liveness endpoint (default 3000) |
| `YT_DLP_PATH` | no | yt-dlp executable (default `yt-dlp` from PATH) |
| `MAX_TRACK_DURATION_SECONDS` | no | Audio longer than this is refused before downloading (default: derived from the 50MB limit, ≈28 min at mp3 quality 0) |
| `ALLOW_PLAYLIST_DOWNLOADS` | no | Playlists are rejected unless `true` (default `false`; set after the 1800-track incident) |

## Tests

- Unit tests live next to the code: `*.test.ts` (use cases — `*.use-case.test.ts`), ports faked.
- Integration tests that raise a real boundary (SQLite, files) live in `tests/`; shared setup — `tests/harness.ts`.
- `bun test` runs both. Release requires typecheck, lint and tests to pass.

## CI/CD

GitHub Actions in `.github/workflows/release.yml`:
1. **test** job — `bun install --frozen-lockfile`, typecheck, lint and `bun test` in the same `oven/bun` image as prod; the release waits for it
2. **release** job — semantic-release on push to `master`/`beta`, bumps version, creates GitHub release, updates `package.json` + `CHANGELOG.md`
3. **docker** job — builds multi-platform image (amd64/arm64), pushes to `ghcr.io/iwwwanow/kanalveschaniya:VERSION` and `:latest`

Versioning via conventional commits. Config in `.releaserc.json`.

## Docs

Flat under `docs/`, per the shared rules:
- `docs/planning.md` — architecture decisions, task priority, open questions
- `docs/testing.md` — manual test scenarios
- `docs/specs/` — specs for individual features/services (e.g. `session-app.specs.md`)
- `docs/diagrams/*.d2` — architecture diagrams
- `docs/backlog/`, `docs/diary/` — standalone notes and session logs
