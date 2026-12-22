# API Logs

Ingest and query HTTP API request metadata per **project**, with optional **caller** attribution, **trace** context, and separate **headers / body** storage.

## Stack

- **Runtime:** [Bun](https://bun.sh/)
- **HTTP:** [Hono](https://hono.dev/)
- **Database:** PostgreSQL + [Drizzle ORM](https://orm.drizzle.team/)

## Quick start

```bash
createdb api_logs
cp .env.example .env
# set DATABASE_URL

make install
cd server && bun run db:migrate
make dev
```

Server: `http://localhost:8080`

### Web UI (Vite + React + MUI)

Uses **TanStack Query** for server state and **TanStack Store** for UI preferences (selected project id, log filter draft vs applied state, with-count toggles).

```bash
make install-all   # or: cd frontend && bun install
make dev-ui        # http://localhost:5173 — proxies `/api` to :8080
```

Set `VITE_API_URL` when serving the built UI from another origin (see `frontend/.env.example`).

## API (v1)

| Method | Path | Notes |
|--------|------|--------|
| GET | `/health` | Liveness |
| CRUD | `/api/v1/projects` | Manage projects & API keys |
| CRUD | `/api/v1/callers` | Per-project callers (`project_id` + unique `identifier`) |
| POST | `/api/v1/logs` | Ingest (requires `X-API-Key`, `X-Environment`) |
| POST | `/api/v1/logs/batch` | Batch ingest |
| GET | `/api/v1/logs` | List + filters (`dateFrom`/`dateTo`, methods, statusCodes, search, callerIds, …). Scoped to auth environment. Send `X-Timezone` for calendar-day bounds. |
| GET | `/api/v1/logs/stats` | Today’s totals for the project env |
| GET | `/api/v1/logs/paths` | Distinct paths today |
| GET | `/api/v1/logs/analytics` | Daily rollups (`days` or `dateFrom`/`dateTo`) from `api_log_daily_analytics` + live today |
| GET | `/api/v1/logs/:id` | One log |
| GET | `/api/v1/logs/:id/details` | Log + headers + body |

### Retention & analytics job

On server start a background job (see `server/src/jobs/pruneAnalytics.ts`):

1. Aggregates completed calendar days into `api_log_daily_analytics`
2. Deletes raw `api_logs` older than `LOG_RETENTION_DAYS` (headers/bodies cascade)

| Env | Default | Meaning |
|-----|---------|---------|
| `LOG_RETENTION_DAYS` | `14` | Keep raw logs this many days |
| `ANALYTICS_TIMEZONE` | `UTC` | Calendar used for daily buckets |
| `PRUNE_JOB_INTERVAL_MS` | `3600000` | Job cadence |
| `PRUNE_JOB_ENABLED` | on | Set `0` / `false` to disable |

### Redis → DB ingest

When `REDIS_URL` is set, the server also runs a worker (`server/src/jobs/redisIngest.ts`) that **BRPOP**s per-project queues and inserts directly into Postgres (same path as HTTP ingest).

Queue key (matches SDK): `api-logs:batch:{environment}:{sha256(apiKey)[0..16]}`

| Env | Default | Meaning |
|-----|---------|---------|
| `REDIS_URL` | — | Required to enable Redis ingest |
| `REDIS_INGEST_ENABLED` | on | Set `0` / `false` to disable |
| `REDIS_INGEST_BATCH_SIZE` | `100` | Extra items drained after each BRPOP |
| `REDIS_INGEST_PROJECT_REFRESH_MS` | `30000` | How often to reload active projects / queue keys |

SDK services enqueue to Redis. By default the SDK also uploads over HTTP (`autoFlush: true`); set `autoFlush: false` to only queue, and run an `ApiLogCollector` in one worker process or this server job.

### Bulk upload (SDK 1.1.0)

- Uploads every `flushIntervalMs` (default 60 s, or a function that is asked again every 5 s), or as soon as `batchSize` rows (500) wait.
- Bodies are gzipped (`compress`, default on). **Update the server first**: older servers cannot read `Content-Encoding: gzip` and ignore a row's `timestamp`.
- Rows leave Redis only after the server took them; a lock lets one process upload at a time.
- **Live mode:** "Go live" on the log UI's API logs page (`POST /api/v1/logs/live {minutes}`, at most 30) makes the collector upload about every 5 s until the time is up. The collector learns it from `liveMsLeft` in the reply to its next upload, so it starts within one `flushIntervalMs` and costs no extra requests. The state is in the server's memory, so a restart ends it.
- At most `maxQueuedRows` (10 000) rows wait in Redis, then the oldest are dropped. A row over `maxRowBytes` (10 000) is queued without its bodies, so the queue stays under about 100 MB.

Primary keys are **UUID v7** (time-ordered), generated in the app.

## Layout

```
server/
  src/ …
  drizzle/
frontend/
  src/ …   # Dashboard, Projects, Users (callers), API logs
```

## License

MIT
