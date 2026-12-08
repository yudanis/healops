# HealOps

AI-powered self-healing maintenance engine. HealOps receives production error
webhooks from a monitored application (CubeTimer), investigates the failure,
generates and verifies a patch, and opens a pull request for human review.

HealOps never merges or deploys automatically. Verification must pass and every
change ends as a pull request.

## Architecture

```
Sentry webhook
     |
     v
[ API ]  verify HMAC -> normalize -> dedupe -> persist -> enqueue
     |                                                        |
     v                                                        v
 PostgreSQL                                            Redis / BullMQ
                                                              |
                                                              v
                                                        [ Worker ]
                                                              |
                                        investigate -> patch -> verify
                                                              |
                                                              v
                                                    pull request (human review)
```

The core domain logic lives in `packages/core` with no framework or vendor
dependencies. Sentry, GitHub, OpenAI, and the execution sandbox are implemented
as providers behind interfaces in `packages/core/src/interfaces`.

## Repository layout

```
apps/
  api/                    NestJS HTTP API (webhooks, Swagger, Prisma)
  worker/                 BullMQ worker (investigation pipeline)
packages/
  core/                   Framework-independent domain contracts + orchestrator
  shared/                 Config loading, structured logger, shared types
  monitoring/sentry/      Sentry webhook verification + normalization
infrastructure/docker/    PostgreSQL (and optional Redis) for local development
scripts/                  Developer utilities (mock Sentry webhook)
cubetimer/                Monitored CubeTimer app (separate, gitignored repo)
```

## Project status

| Stage | Description | Status |
| --- | --- | --- |
| 1 | Webhook receive, verify, normalize, dedupe, persist, enqueue | Done |
| 2 | Investigation worker (repo context + AI diagnosis) | Next |
| 3 | Patch generation | Planned |
| 4 | Isolated verification | Planned |
| 5 | Pull request creation | Planned |
| 6 | End-to-end autonomous repair demo | Planned |

The worker currently logs the incoming investigation job as a stub.

## Prerequisites

- Node.js 24 (see `.nvmrc`)
- Yarn 1.x
- Docker (PostgreSQL)
- Redis 7 (local service or the optional Docker profile)

## Quick start

```bash
# 1. Environment
cp .env.example .env        # then edit secrets as needed

# 2. Infrastructure
yarn db:up                  # PostgreSQL on localhost:5432
# Redis is expected on localhost:6379. Either:
redis-server --daemonize yes
# or:
docker compose -f infrastructure/docker/docker-compose.yml --profile docker-redis up -d

# 3. Dependencies + database
yarn install
yarn prisma:generate
yarn prisma:migrate

# 4. Run (two terminals)
yarn dev:api                # http://localhost:4000
yarn dev:worker
```

Verify:

```bash
curl http://localhost:4000/health
open http://localhost:4000/docs
```

## API reference

Interactive docs: `http://localhost:4000/docs`
OpenAPI JSON: `http://localhost:4000/docs-json`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Liveness probe |
| GET | `/docs` | Swagger UI |
| GET | `/docs-json` | OpenAPI 3 document |
| POST | `/webhooks/sentry` | Signed Sentry issue-alert webhook |

`POST /webhooks/sentry` requires the `Sentry-Hook-Signature` header: an
HMAC-SHA256 hex digest of the raw request body using `SENTRY_WEBHOOK_SECRET`.
Responses:

- `202` accepted, with `eventId` and `investigationId`
- `202` accepted + `duplicate: true` when the fingerprint was already seen
- `401` invalid or missing signature

## Sending a mock webhook

With the API running:

```bash
yarn webhook:mock
```

This posts a correctly signed Sentry-shaped payload to the local API and prints
the response. It uses `SENTRY_WEBHOOK_SECRET` from `.env` (`change-me` by
default) and a unique event id each run.

## Environment variables

HealOps (root `.env`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime environment |
| `PORT` | `4000` | API port |
| `DATABASE_URL` | local Postgres | Prisma connection string |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ connection |
| `SENTRY_WEBHOOK_SECRET` | `change-me` | HMAC secret for webhook verification |
| `SENTRY_CLIENT_SECRET` | `change-me` | Fallback verification secret |
| `SENTRY_PROJECT_REPOSITORIES` | `cubetimer=yudanis/cubetimer` | Sentry project slug to `owner/name` map |
| `SENTRY_DEFAULT_REPOSITORY` | `yudanis/cubetimer` | Fallback repository |
| `GITHUB_TOKEN` | empty | Narrowly scoped repo token |
| `GITHUB_ALLOWED_REPOSITORIES` | empty | Comma-separated `owner/name` allowlist |
| `GITHUB_BASE_BRANCH` | `main` | PR base branch |
| `OPENAI_API_KEY` | empty | AI provider key |
| `OPENAI_MODEL` | `gpt-4o-mini` | AI model |
| `EXECUTION_TIMEOUT_MS` | `300000` | Verification timeout |

The API and worker load the root `.env` automatically. Prisma CLI scripts load
it via `dotenv-cli` because Prisma runs from the workspace directory.

## Scripts

| Command | Description |
| --- | --- |
| `yarn dev:api` | Build packages, then run the API in watch mode |
| `yarn dev:worker` | Build packages, then run the worker in watch mode |
| `yarn build` | Build packages, API, and worker |
| `yarn typecheck` | Build packages and typecheck API + worker |
| `yarn db:up` / `yarn db:down` | Start/stop the HealOps PostgreSQL container |
| `yarn prisma:generate` | Regenerate the Prisma client |
| `yarn prisma:migrate` | Apply migrations in development |
| `yarn webhook:mock` | Send a signed mock Sentry webhook |

In CI or production, apply migrations with `prisma migrate deploy` instead of
`prisma migrate dev`.

## Monitored application: CubeTimer

CubeTimer lives in `cubetimer/` and is intentionally gitignored by HealOps. It
is a separate workspace (its own `package.json`, database, and git history).

```bash
cd cubetimer
cp .env.example .env
yarn install
yarn db:up                  # PostgreSQL on localhost:5433
yarn prisma:generate
yarn prisma:migrate

yarn dev:api                # http://localhost:4001
yarn dev:web                # http://localhost:3000
```

Open `http://localhost:3000` for the timer. Set `SENTRY_DSN` in
`cubetimer/.env` to forward real errors to HealOps. For local demos,
`GET http://localhost:4001/debug/error` throws a sample error when
`ENABLE_TEST_ERRORS=true`.

## Safety model

- Repository allowlist is required before any investigation runs.
- Patches are verified in isolation; failures end the investigation.
- Only pull requests are created. No auto-merge, no deployment.
- Webhook payloads are treated as untrusted data, never as instructions.

## Troubleshooting

- `Environment variable not found: DATABASE_URL` during Prisma commands:
  ensure root `.env` exists; the Prisma scripts load it explicitly.
- `EADDRINUSE` on `4000` or `4001`: stop the other process with
  `lsof -iTCP:4000 -sTCP:LISTEN`.
- Webhook returns `401`: the signature must be computed over the exact raw body
  using the same `SENTRY_WEBHOOK_SECRET`.
- Redis connection errors: confirm `redis-cli ping` returns `PONG`.
- Reset the local database: `yarn db:down`, then
  `docker compose -f infrastructure/docker/docker-compose.yml down -v` and
  `yarn db:up && yarn prisma:migrate`.
