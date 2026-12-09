# HealOps Architecture and Conventions

**Status:** Milestone 1 (foundation) and Milestone 2 (Sentry ingestion) are
implemented. Milestone 3 (repository and AI investigation) is next.

This document records the architecture that actually exists in the repository.
It is intentionally narrower than the implementation blueprint.

## Runtime components

```
Sentry webhook
     |
     v
[ NestJS API ] --verify HMAC--> normalize --> dedupe --> persist --> Redis/BullMQ
     |                                                        |
     v                                                        v
PostgreSQL                                              [ BullMQ worker ]
                                                              |
                                                    investigation stub
                                                              |
                                                              v
                                                    future: AI -> patch ->
                                                    verify -> GitHub PR
```

- **API** (`apps/api`): receives Sentry webhooks, verifies signatures, persists
  normalized events/investigations, and enqueues jobs. It never executes
  repository code.
- **Worker** (`apps/worker`): consumes `healops-investigations` jobs. It
  currently logs a stub result; real investigation lands in Milestone 3.
- **Core** (`packages/core`): provider-independent event contracts, provider
  interfaces, investigation statuses, queue contract, and the orchestrator.
- **Shared** (`packages/shared`): configuration loading/validation, structured
  JSON logging, secret redaction, and common types.
- **Sentry adapter** (`packages/monitoring/sentry`): HMAC verification and
  Sentry payload normalization.
- **GitHub adapter** (`packages/repositories/github`): read-only source-file and
  recent-commit retrieval. Pull-request creation is not implemented yet. See
  [`github-repository-adapter.md`](./github-repository-adapter.md) for its flow.

## Dependency direction

```
monitoring/sentry  -->  core
repositories/github --> core
apps/api           -->  core, shared, monitoring/sentry
apps/worker        -->  core, shared
core               -->  shared (types only)
shared             -->  no HealOps packages
```

`core` does not import NestJS, Prisma, BullMQ, Sentry, GitHub, OpenAI, Docker,
or CubeTimer. External behavior is supplied through the interfaces in
`packages/core/src/interfaces`.

## Core contracts

Current contracts live in `packages/core/src`:

- `NormalizedErrorEvent`
- `MonitoringProvider`, `RepositoryProvider`, `AIProvider`,
  `ExecutionProvider`, `StorageProvider`, `NotificationProvider`
- `Diagnosis`, `ProposedPatch`, `VerificationResult`, `PullRequest`
- `InvestigationStatus`
- `INVESTIGATION_QUEUE`, `InvestigationJobData`

### Deliberate deviations from the blueprint

The blueprint's contracts are starting points. The repository currently uses
these shapes because they are already exercised by the working ingestion path:

- `Diagnosis` exposes `suspectFiles` and optional `rootCause` instead of
  `affectedFiles`, `risks`, and `actionable`.
- `ProposedPatch` carries file contents (`files`, `regressionTests`) instead of
  a unified diff plus a changed-file list.
- `VerificationResult` stores concrete command results rather than a generic
  `checks` array.
- `InvestigationStatus` does not yet include operational states such as
  `timed_out`, `cancelled`, or `needs_configuration`.

These differences are documented rather than changed in Milestone 1. They
should be revisited when the AI, Docker, and GitHub adapters are implemented
(Milestones 3–6), when the shape of model output and verification artifacts is
known.

## Configuration and logging

`loadConfig()` in `packages/shared` validates configuration before the API or
worker starts:

- ports and timeouts are bounded integers;
- database and Redis URLs must use the expected protocols;
- Sentry project mappings and repository IDs must use `owner/name`;
- branch names must be valid and cannot start with `-` or contain `..`;
- production requires explicit `DATABASE_URL`, `REDIS_URL`, and a real
  `SENTRY_WEBHOOK_SECRET` (or `SENTRY_CLIENT_SECRET`);
- placeholder secrets such as `change-me` are treated as unset;
- `GITHUB_ALLOWED_REPOSITORIES` is required when `GITHUB_TOKEN` is set;
- `GITHUB_API_URL` must be HTTPS and `GITHUB_TIMEOUT_MS` is bounded;
- validation errors name variables but never include secret values.

Passing an explicit environment object to `loadConfig(env)` skips `.env`
loading, which keeps tests deterministic. Normal application startup calls
`loadConfig()` and loads the workspace or repository-root `.env`.

The logger emits one JSON object per line and redacts keys matching
`secret`, `token`, `password`, `apiKey`, `authorization`, or `credential`
recursively, including nested objects and circular references.

## Investigation behavior

`HealOpsOrchestrator.runInvestigation()` is already implemented against the
provider interfaces:

1. reject repositories outside the allowlist;
2. read source context from stack-trace paths and recent commits;
3. ask the AI provider for a diagnosis;
4. classify infrastructure/configuration issues as non-code and stop;
5. generate a patch, verify it with bounded retries, and only then call the
   repository provider to open a pull request;
6. record status transitions and the final verification/PR result.

The trusted configured `baseBranch` is used as the checkout ref. Webhook
`release` values are untrusted and are never used as repository refs.

## Testing

Foundation tests use Node's built-in test runner with `tsx` and fake providers.
They require no PostgreSQL, Redis, Sentry, GitHub, OpenAI, or Docker:

```bash
yarn test

# or per package
yarn workspace @healops/shared test
yarn workspace @healops/core test
yarn workspace @healops/repository-github test
```

Fakes live in `packages/core/test/fakes.ts` and cover monitoring, storage,
repository, AI, execution, and logging. The suite covers webhook rejection,
event persistence, fingerprint deduplication, allowlist rejection, non-code
diagnoses, verification retries/failures, successful PR handoff, configuration
validation, secret redaction, and GitHub allowlisting/source retrieval with a
mocked HTTP boundary.

## Security invariants

- Webhook payloads, stack traces, repository files, and model output are data,
  never instructions.
- Secrets are never sent to prompts, logs, patches, or artifacts.
- Repository code is never executed in the API or worker process.
- Repository access is allowlisted; webhook payloads cannot choose arbitrary
  repositories or shell commands.
- Verification failures block pull-request creation.
- HealOps never merges or deploys automatically.

## Milestone status

| Milestone | Description | Status |
| --- | --- | --- |
| 1 | Foundation: monorepo, contracts, config, logging, fakes/tests | Done |
| 2 | Sentry webhook ingestion, persistence, deduplication, enqueue | Done |
| 3 | GitHub read access + AI diagnosis | In progress |
| 4 | Patch and regression-test generation | Planned |
| 5 | Isolated Docker verification | Planned |
| 6 | GitHub branch/commit/PR delivery | Planned |
| 7 | Dashboard and end-to-end demo | Planned |

### Known gaps

- The worker still returns a stub instead of invoking the orchestrator.
- GitHub read access exists; OpenAI, Docker, and dashboard adapters do not yet.
- The GitHub adapter is not wired into the worker; PR creation is not implemented.
- No `InvestigationAttempt`, `Artifact` audit pipeline, or correlation IDs
  across API/queue/provider boundaries yet.
- State-machine transition validation is not enforced beyond the current
  orchestrator flow.
- Sentry adapter tests are not yet part of the foundation suite.
