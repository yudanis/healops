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
                                                   diagnose -> patch
                                                              |
                                                              v
                                                 next: verify in Docker
                                                              |
                                                              v
                                                    pull request (human review)
```

The core domain logic lives in `packages/core` with no framework or vendor
dependencies. Sentry, GitHub, OpenAI, and the execution sandbox are implemented
as providers behind interfaces in `packages/core/src/interfaces`.

See `docs/architecture.md` for current conventions, dependency rules, testing,
and milestone status.

## Repository layout

```
apps/
  api/                    NestJS HTTP API (webhooks, Swagger, Prisma)
  worker/                 BullMQ worker (investigation pipeline)
packages/
  core/                   Framework-independent domain contracts + orchestrator
  shared/                 Config loading, structured logger, shared types
  monitoring/sentry/      Sentry webhook verification + normalization
  repositories/github/    Read-only GitHub source/commit adapter
  ai/openai/              OpenAI structured diagnosis adapter
  storage/prisma/         Shared Prisma storage provider (API + worker)
  delivery/n8n/           Optional signed PR delivery to n8n
infrastructure/docker/    PostgreSQL (and optional Redis) for local development
scripts/                  Developer utilities (mock Sentry webhook)
cubetimer/                Monitored CubeTimer app (separate, gitignored repo)
```

## Project status

| Milestone | Description | Status |
| --- | --- | --- |
| 1 | Foundation: monorepo, contracts, configuration, logging, fakes/tests | Done |
| 2 | Sentry ingestion, persistence, deduplication, enqueue | Done |
| 3 | GitHub read access + AI diagnosis | In progress |
| 4 | Patch and regression-test generation | In progress |
| 5 | Isolated Docker verification | Planned |
| 6 | GitHub branch/commit/PR delivery | Planned |
| 7 | Dashboard and end-to-end demo | Planned |

The GitHub read-only adapter (`getFile`, `getRecentCommits`), OpenAI structured
diagnosis and patch generation, shared Prisma storage, and the optional n8n
delivery adapter are implemented and tested. The worker now gathers source
context, persists a diagnosis, generates a minimal patch with regression tests,
and stops at `patch_generated`. Isolated Docker verification and PR delivery
wiring are next. Tests run against fake providers/mocked HTTP and require no
external services.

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

# 5. Run tests (no external services required)
yarn test
```

Verify:

```bash
curl http://localhost:4000/health
open http://localhost:4000/docs
```

## Testing

Tests use Node's built-in test runner with `tsx` and fake providers. They do not
require PostgreSQL, Redis, Sentry, GitHub, OpenAI, or Docker.

```bash
yarn test
```

The suite covers webhook rejection, event persistence, fingerprint
deduplication, diagnosis and patch-generation stages, repository allowlist
enforcement, non-code diagnosis handling, verification retries/failures,
successful pull-request handoff, configuration validation, and log redaction.
GitHub tests cover allowlisting, source decoding, commit mapping, path traversal
rejection, size limits, and API/rate limit failures. OpenAI tests cover prompt
context/redaction, diagnosis/patch JSON parsing, patch path/content validation,
invalid responses, API errors, timeouts, and missing keys. n8n delivery tests
cover payload signing, webhook headers, timeouts, and response validation using
a mocked fetch.

## API reference

Interactive docs: `http://localhost:4000/docs`
OpenAPI JSON: `http://localhost:4000/docs-json`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Liveness probe |
| GET | `/docs` | Swagger UI |
| GET | `/docs-json` | OpenAPI 3 document |
| POST | `/webhooks/sentry` | Signed Sentry issue-alert webhook |
| GET | `/investigations/:id` | Investigation status, diagnosis, and patch |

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
the response. It reads `SENTRY_WEBHOOK_SECRET` from `.env` and exits with a
clear error if the value is missing or still a placeholder such as `change-me`.
Set a real development secret before running the mock.

## Investigation pipeline

The worker consumes `healops-investigations` jobs and runs two stages:

1. `HealOpsOrchestrator.runDiagnosis()` rejects repositories outside
   `GITHUB_ALLOWED_REPOSITORIES`, reads stack-trace source files and recent
   commits, asks OpenAI for a bounded evidence-based diagnosis, and persists
   status `diagnosed`.
2. `HealOpsOrchestrator.runPatchGeneration()` refuses infrastructure or
   configuration diagnoses, asks OpenAI for complete source files plus at least
   one regression test, validates paths/content, and persists status
   `patch_generated`.

Inspect results at `GET /investigations/:id` or in Swagger. This pipeline needs
`OPENAI_API_KEY`, `GITHUB_TOKEN`, and a non-empty allowlist; it never executes
generated code, verifies, or opens a pull request yet. See
[`docs/openai-diagnosis-adapter.md`](docs/openai-diagnosis-adapter.md) for
context limits, validation, and safety boundaries. Configuration is documented
below.

## PR delivery

Repository reads and PR delivery are separate. The optional n8n delivery
adapter posts a signed `DeliveryRequest` to an external workflow after
verification passes. Set `DELIVERY_PROVIDER=n8n` and configure
`N8N_WEBHOOK_URL`/`N8N_WEBHOOK_SECRET`. The workflow contract and signature
verification are documented in
[`docs/n8n-pr-delivery.md`](docs/n8n-pr-delivery.md).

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
| `SENTRY_PROJECT_REPOSITORIES` | `cubetimer-server=yudanis/cubetimer,cubetimer-web=yudanis/cubetimer` | Sentry project slug to `owner/name` map |
| `SENTRY_DEFAULT_REPOSITORY` | `yudanis/cubetimer` | Fallback repository |
| `GITHUB_TOKEN` | empty | Narrowly scoped repo token |
| `GITHUB_ALLOWED_REPOSITORIES` | empty | Comma-separated `owner/name` allowlist |
| `GITHUB_BASE_BRANCH` | `main` | PR base branch |
| `GITHUB_API_URL` | `https://api.github.com` | GitHub API base URL (HTTPS) |
| `GITHUB_TIMEOUT_MS` | `10000` | GitHub request timeout |
| `OPENAI_API_KEY` | empty | AI provider key |
| `OPENAI_MODEL` | `gpt-4o-mini` | AI model |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL (HTTPS) |
| `OPENAI_TIMEOUT_MS` | `30000` | OpenAI request timeout |
| `DELIVERY_PROVIDER` | `unavailable` | PR delivery: `unavailable` or `n8n` |
| `N8N_WEBHOOK_URL` | empty | Signed n8n PR delivery webhook |
| `N8N_WEBHOOK_SECRET` | empty | HMAC secret for n8n delivery |
| `N8N_TIMEOUT_MS` | `10000` | n8n delivery timeout |
| `EXECUTION_TIMEOUT_MS` | `300000` | Verification timeout |

The API and worker load the root `.env` automatically. Prisma CLI scripts load
it via `dotenv-cli` because Prisma runs from the workspace directory.

When `DELIVERY_PROVIDER=n8n`, both `N8N_WEBHOOK_URL` and
`N8N_WEBHOOK_SECRET` are required. See
[`docs/n8n-pr-delivery.md`](docs/n8n-pr-delivery.md) for the webhook contract,
signature verification, and workflow outline.

Configuration is validated at startup. Invalid ports, timeouts, URLs,
repository IDs, project mappings, or branch names cause a `ConfigurationError`
before the process starts. Placeholder secrets such as `change-me` are treated
as unset. Production requires explicit `DATABASE_URL`, `REDIS_URL`, and a real
`SENTRY_WEBHOOK_SECRET` (or `SENTRY_CLIENT_SECRET`). A `GITHUB_TOKEN` requires a
non-empty `GITHUB_ALLOWED_REPOSITORIES`. Validation errors name variables but
never include secret values.

## Scripts

| Command | Description |
| --- | --- |
| `yarn dev:api` | Build packages, then run the API in watch mode |
| `yarn dev:worker` | Build packages, then run the worker in watch mode |
| `yarn build` | Build packages, API, and worker |
| `yarn typecheck` | Build packages and typecheck API + worker |
| `yarn test` | Run package tests with fake providers/mocked HTTP |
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

### Sentry projects

CubeTimer is instrumented with two Sentry projects in the `global-solusindo-asia` org:

| Project | Surface | SDK | DSN variable |
| --- | --- | --- | --- |
| `cubetimer-server` | NestJS API | `@sentry/nestjs` | `SENTRY_DSN` in `cubetimer/.env` |
| `cubetimer-web` | Next.js web | `@sentry/nextjs` | `NEXT_PUBLIC_SENTRY_DSN` in `apps/web/.env.local` |

Both projects capture errors, tracing, and logs; the web project also enables
Session Replay. The API runs profiling with the `@sentry/profiling-node`
integration. Set `SENTRY_RELEASE` / `NEXT_PUBLIC_SENTRY_RELEASE` in production
so issues link to releases.

For readable production web stack traces, set `SENTRY_AUTH_TOKEN` (an org auth
token with release access) when running `next build`; `withSentryConfig` uploads
source maps to `cubetimer-web`. Never commit the token.

### Connecting Sentry to HealOps

Both projects deliver issue alerts to HealOps through one internal Sentry
integration:

1. In Sentry, create an **internal integration** named `HealOps` with the
   `event:read` scope and **Alert Rule Action** enabled. Point its webhook URL
   at `https://<public-api-host>/webhooks/sentry`.
2. For local development, expose the API with `ngrok http 4000` and use the
   generated `https://<tunnel>.ngrok-free.app/webhooks/sentry` URL.
3. Copy the integration's **Client Secret** into `SENTRY_WEBHOOK_SECRET` (and
   `SENTRY_CLIENT_SECRET`) in the root `.env`, then restart the API.
4. In each Sentry project (`cubetimer-server`, `cubetimer-web`), create an issue
   alert:
   - Name: `HealOps: notify on new issue`
   - Triggers: `first-seen` and `regression`
   - Action: `webhook` to the `HealOps` integration
   - Frequency: 5 minutes
   - Environment: any

Sentry identifies the source project with the numeric `data.event.project` id
and the project-scoped `data.event.url`. HealOps parses both, so the same error
in the server and web projects becomes two independent investigations. Both
projects have been verified end to end: Sentry delivered `202 Accepted`
webhooks, HealOps persisted `ErrorEvent`/`Investigation` rows, and the worker
processed the queued jobs.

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
