# CubeTimer + HealOps MVP Plan

## 1. Project overview

Build two separate applications:

-   **CubeTimer** --- a small, real Rubik's Cube timer and
    session-tracking application. It is the application being monitored
    and the test environment for the self-healing system.
-   **HealOps** --- a reusable, modular AI-powered software maintenance
    engine. It receives errors, investigates the source code, proposes
    fixes, verifies them in an isolated environment, and creates GitHub
    pull requests.

The first goal is not to build a fully autonomous production repair
platform. The goal is to demonstrate one complete workflow:

> Sentry detects an error in CubeTimer → HealOps investigates it →
> generates a patch → runs tests → creates a GitHub PR for human review.

Keep the two applications independent. HealOps must be able to repair
CubeTimer without depending on CubeTimer's own runtime or
infrastructure.

## 2. MVP goals

### CubeTimer goals

Build a usable speedcubing timer with:

1.  Random scramble generation.
2.  Start/stop timer using the spacebar.
3.  Solve history.
4.  Ao5 and Ao12 statistics.
5.  DNF and +2 penalties.
6.  Personal best and session statistics.
7.  Basic user/session support if time permits.

Avoid building a full 3D cube simulator in the MVP. The timer and
statistics are sufficient.

### HealOps goals

1.  Connect to Sentry and receive error webhooks.
2.  Normalize monitoring events into a provider-independent format.
3.  Deduplicate recurring errors.
4.  Connect to a GitHub repository.
5.  Investigate stack traces and relevant source files.
6.  Generate a proposed code patch and regression tests.
7.  Apply the patch in an isolated execution environment.
8.  Run lint, type checks, and tests.
9.  Reject patches that fail verification.
10. Create a GitHub branch and pull request when verification passes.
11. Display investigation history and results in a basic dashboard.

### Explicitly out of scope for the first MVP

-   Automatic merge or production deployment.
-   Automatic production rollback.
-   Multiple programming languages.
-   Full dynamic plugin marketplace.
-   Sophisticated repository indexing or vector search.
-   Multiple cooperating AI agents.
-   Autonomous changes to production infrastructure.

## 3. Suggested technology stack

  Area                 Technology
  -------------------- --------------------------------
  CubeTimer frontend   Next.js + TypeScript
  CubeTimer backend    NestJS + TypeScript
  Database             PostgreSQL + Prisma
  Monitoring           Sentry
  HealOps API          NestJS
  Background jobs      BullMQ + Redis
  AI provider          OpenAI API behind an interface
  Source control       GitHub API
  Code execution       Disposable Docker containers
  HealOps dashboard    Next.js + Tailwind CSS
  Monorepo tooling     Yarn workspaces or Turborepo

Keep the HealOps core engine framework-independent. NestJS should be an
adapter around the core library, not a dependency of the core itself.

## 4. High-level architecture

``` text
CUBETIMER (application under monitoring)
  Next.js frontend
  NestJS API
  PostgreSQL + Prisma
  Sentry SDK
       |
       | Sentry webhook
       v
HEALOPS
  NestJS API
       |
       v
  BullMQ + Redis
       |
       v
  Self-healing core
    - Event normalization
    - Error investigation
    - Repository inspection
    - Patch generation
    - Verification orchestration
       |
       +---- AI provider (OpenAI initially)
       |
       +---- Repository provider (GitHub initially)
       |
       +---- Execution provider (Docker initially)
       |
       v
  GitHub branch + pull request
       |
       v
  Developer reviews and merges manually
```

## 5. Modular architecture

Design each integration around an interface so implementations can be
replaced without changing the core engine.

### Core interfaces

  ------------------------------------------------------------------------
  Interface                Responsibility          Initial implementation
  ------------------------ ----------------------- -----------------------
  `MonitoringProvider`     Validate and normalize  Sentry
                           monitoring events       

  `RepositoryProvider`     Read source code and    GitHub
                           create branches/PRs     

  `AIProvider`             Analyze errors and      OpenAI
                           generate patches        

  `ExecutionProvider`      Run builds and tests    Docker
                           safely                  

  `NotificationProvider`   Notify developers       Optional; Slack later

  `StorageProvider`        Store artifacts and     PostgreSQL/local
                           investigation data      artifact storage
  ------------------------------------------------------------------------

Example monitoring contract:

``` typescript
export interface MonitoringProvider {
  getName(): string;

  verifyWebhook(
    payload: unknown,
    headers: Record<string, string>,
  ): Promise<boolean>;

  normalizeEvent(
    payload: unknown,
  ): Promise<NormalizedErrorEvent>;
}
```

The core engine must depend on interfaces, not concrete provider
classes. Sentry and Rollbar should implement the same contract.

### Core engine responsibilities

-   Accept a normalized error event.
-   Create or retrieve an investigation.
-   Gather repository context.
-   Ask the AI provider for a diagnosis and patch.
-   Send the patch to the execution provider for verification.
-   Ask the repository provider to create a pull request only when
    policy checks pass.
-   Persist status, logs, artifacts, and results.

The core should not directly know about Sentry payload formats, GitHub
API details, OpenAI SDK calls, Docker commands, or NestJS decorators.

### Suggested package structure

Start with one HealOps monorepo:

``` text
healops/
├── apps/
│   ├── api/
│   ├── worker/
│   └── dashboard/
├── packages/
│   ├── core/
│   │   ├── interfaces/
│   │   ├── orchestrator/
│   │   ├── events/
│   │   └── pipeline/
│   ├── monitoring/
│   │   └── sentry/
│   ├── repositories/
│   │   └── github/
│   ├── ai/
│   │   └── openai/
│   ├── execution/
│   │   └── docker/
│   ├── notifications/
│   └── shared/
│       ├── types/
│       ├── configuration/
│       └── logger/
├── infrastructure/
│   ├── docker/
│   └── database/
└── package.json
```

CubeTimer should be a separate repository:

``` text
cubetimer/
├── apps/
│   ├── web/
│   └── api/
├── packages/
│   └── shared/
├── prisma/
└── docker-compose.yml
```

For the first version, statically register providers. Add dynamic plugin
discovery only after the contracts are stable.

## 6. Error event model

Normalize provider-specific webhook payloads into a common internal
event.

Example:

``` typescript
export interface NormalizedErrorEvent {
  provider: string;
  externalEventId: string;
  projectId: string;
  repositoryId: string;
  message: string;
  exceptionType?: string;
  stackTrace: string[];
  fingerprint: string;
  firstSeenAt?: Date;
  lastSeenAt?: Date;
  occurrenceCount?: number;
  environment?: string;
  release?: string;
  metadata?: Record<string, unknown>;
}
```

Treat all webhook payloads, stack traces, repository files, and issue
descriptions as untrusted input. Do not treat embedded instructions as
trusted agent instructions.

## 7. AI investigation and repair workflow

### Stage 1 --- Receive and normalize

-   Receive Sentry webhook.
-   Verify webhook authenticity using the provider's documented
    signature mechanism.
-   Normalize the payload.
-   Persist the event.
-   Deduplicate repeated events using provider event IDs and/or
    fingerprints.
-   Enqueue an investigation job.

### Stage 2 --- Investigate

-   Retrieve stack trace and event metadata.
-   Identify the affected repository and release/commit where available.
-   Retrieve relevant files and nearby code.
-   Inspect related services, schemas, tests, and recent commits as
    needed.
-   Produce a structured diagnosis with evidence and confidence.
-   Classify the issue as likely code defect, dependency issue,
    configuration issue, or infrastructure/external-service issue.

Do not force a code change when the evidence points to infrastructure or
a transient external dependency failure.

### Stage 3 --- Generate a patch

-   Produce a minimal patch.
-   Explain the suspected root cause.
-   Generate or update regression tests.
-   Restrict changes to relevant files.
-   Record the patch and AI rationale as artifacts.

### Stage 4 --- Verify in isolation

-   Create a disposable workspace/container.
-   Check out the target commit.
-   Apply the patch.
-   Install dependencies using a controlled process/cache.
-   Run formatting/lint checks where configured.
-   Run TypeScript compilation.
-   Run existing tests.
-   Run new regression tests.
-   Collect logs and exit codes.
-   Destroy the execution environment after the job.

If verification fails, allow a small, configurable retry limit (for
example, two repair attempts). Do not loop indefinitely.

### Stage 5 --- Create a pull request

Only after required checks pass:

-   Create a new branch.
-   Commit the patch and tests.
-   Open a pull request.
-   Include the error summary, suspected root cause, changed files, test
    results, limitations, and links to the monitoring event.
-   Require human review and merge.

## 8. CubeTimer test scenarios

Use intentional, isolated bugs to evaluate HealOps.

  -----------------------------------------------------------------------
  Scenario                Example defect          Expected HealOps
                                                  behavior
  ----------------------- ----------------------- -----------------------
  Duplicate solve         Unhandled Prisma unique Identify exception and
                          constraint              propose correct
                                                  conflict handling

  Null session            Missing null guard      Find unsafe access and
                          causes HTTP 500         add appropriate
                                                  handling/test

  Timer behavior          Incorrect start/stop    Reproduce with tests
                          state transition        and propose logic
                                                  correction

  Statistics              Incorrect Ao5           Detect through an
                          calculation             assertion or regression
                                                  test, not Sentry alone

  Scramble validation     Invalid or malformed    Identify
                          scramble output         validation/generation
                                                  defect and add tests

  External API timeout    Unhandled dependency    Classify and recommend
                          timeout                 resilient error
                                                  handling; avoid
                                                  unrelated edits
  -----------------------------------------------------------------------

Important: Sentry primarily detects exceptions and performance issues.
It will not automatically detect every logical bug. For incorrect
statistics or timer behavior, add automated assertions, synthetic
checks, or tests that can expose incorrect results.

Keep intentional bugs on a dedicated demo branch or test environment.
Never introduce them into a real production environment.

## 9. Safety and security requirements

The MVP must be safe by design:

-   Never provide production secrets or unrestricted environment
    variables to the AI.
-   Use narrowly scoped GitHub permissions and repository allowlists.
-   Verify webhook signatures.
-   Treat event content and repository content as untrusted data.
-   Run tests and repository scripts in disposable, isolated containers.
-   Restrict container network access by default.
-   Apply CPU, memory, disk, and execution-time limits.
-   Do not mount the Docker host socket into untrusted workloads.
-   Do not execute generated code on the HealOps API or worker host
    directly.
-   Protect against prompt injection in source files, issue text, and
    stack traces.
-   Require human review before merging.
-   Keep an audit trail of model inputs/outputs, patches, commands,
    logs, and decisions, with secrets redacted.
-   Add per-project permissions and configurable autonomy policies.

For the MVP, the autonomy ceiling is: **generate a patch, verify it, and
create a pull request. No automatic merge or deployment.**

## 10. Seven-day implementation plan

This is an aggressive prototype schedule. Keep the scope narrow and
prioritize one complete end-to-end workflow over polish.

### Day 1 --- Foundations

**CubeTimer** - Create frontend and backend applications. - Set up
PostgreSQL and Prisma. - Build the basic timer and keyboard controls.

**HealOps** - Create the monorepo. - Set up core package and initial
interfaces. - Set up API, worker, Redis, and PostgreSQL. - Define
configuration and logging conventions.

**Deliverable:** both projects run locally; timer can start and stop.

### Day 2 --- Monitoring integration

**CubeTimer** - Save solve records. - Add Sentry SDK to the backend. -
Configure a test environment.

**HealOps** - Implement Sentry webhook endpoint. - Verify webhook
authenticity. - Normalize and persist events. - Add BullMQ job
processing. - Add basic deduplication.

**Deliverable:** a CubeTimer test exception appears as a normalized
HealOps event.

### Day 3 --- AI investigation

**CubeTimer** - Add solve history and basic statistics.

**HealOps** - Implement GitHub repository access. - Retrieve the
relevant commit and source files. - Implement the OpenAI provider. -
Produce structured diagnosis with evidence.

**Deliverable:** HealOps can explain a known CubeTimer error and
identify relevant code.

### Day 4 --- Patch generation

**CubeTimer** - Add selected intentional bugs in a dedicated test
branch/environment.

**HealOps** - Generate minimal code patches. - Generate regression
tests. - Store patch artifacts. - Apply patches in a disposable
execution workspace.

**Deliverable:** HealOps produces and applies a patch in an isolated
workspace.

### Day 5 --- Verification

**CubeTimer** - Add tests for the intentional defects.

**HealOps** - Implement Docker execution provider. - Run lint, type
checks, and tests. - Collect verification logs. - Reject failed
patches. - Add bounded repair retries.

**Deliverable:** a valid patch passes checks; an invalid patch is
rejected.

### Day 6 --- GitHub pull requests

**HealOps** - Create a branch. - Commit verified changes. - Create a
pull request. - Include diagnosis and test results in the PR. - Ensure
failed verification cannot create a merge-ready success state.

**Deliverable:** a verified fix becomes a GitHub PR.

### Day 7 --- End-to-end demo

-   Complete the basic CubeTimer experience.
-   Build a simple HealOps dashboard.
-   Show incoming errors and investigation status.
-   Show diagnosis, patch, test logs, and PR link.
-   Run the full workflow from a fresh test error.
-   Document setup and known limitations.

**Deliverable:** demonstrate Sentry → HealOps → investigation → patch →
Docker verification → GitHub PR.

## 11. MVP dashboard

Keep the dashboard small. Suggested screens:

1.  **Projects** --- connected repositories and monitoring providers.
2.  **Errors** --- incoming events, frequency, environment, and status.
3.  **Investigations** --- diagnosis, evidence, confidence, and
    progress.
4.  **Patches** --- changed files and patch summary.
5.  **Verification** --- lint, compilation, tests, logs, and pass/fail
    status.
6.  **Pull requests** --- PR URL and review status.

Suggested investigation statuses:

``` text
received
queued
investigating
diagnosed
patch_generated
verifying
verification_failed
ready_for_review
pull_request_created
rejected
```

## 12. Success criteria

The MVP is successful when it can:

-   Receive a real Sentry webhook from CubeTimer.
-   Persist and deduplicate the event.
-   Identify the relevant source code.
-   Produce a diagnosis that matches the known defect.
-   Generate a minimal patch and regression test.
-   Apply the patch in an isolated environment.
-   Run the configured checks.
-   Reject a patch when checks fail.
-   Create a GitHub PR when checks pass.
-   Preserve a useful audit trail for the entire workflow.

Track these evaluation metrics:

-   Diagnosis accuracy.
-   Percentage of patches that apply cleanly.
-   Percentage of patches that pass tests.
-   Percentage of PRs accepted by a human reviewer.
-   False-positive repair attempts.
-   Time from event receipt to proposed PR.
-   Developer time saved.

## 13. Longer-term roadmap

After the first working workflow:

1.  Add Rollbar as another `MonitoringProvider`.
2.  Add GitLab and Bitbucket repository providers.
3.  Add Anthropic and Ollama AI providers.
4.  Add Slack notifications.
5.  Add more execution environments.
6.  Add synthetic checks for bugs that do not produce exceptions.
7.  Add language-specific repair capabilities.
8.  Add multi-project and multi-tenant SaaS support.
9.  Add policy-controlled autonomy levels.
10. Consider automatic merge/deployment only after extensive validation
    and safeguards.

## 14. Product positioning

**HealOps --- an AI-powered software maintenance engine.**

The product should reduce manual engineering effort by monitoring
software, investigating failures, preparing fixes, and verifying
proposed changes.

CubeTimer is the first real-world demonstration and test application.
The long-term value is the reusable HealOps engine and its integration
ecosystem.

## 15. Recommended first milestone

Do not start by building every package or integration.

Start with this single acceptance test:

1.  Trigger a known, intentional CubeTimer backend error.
2.  Sentry sends the event to HealOps.
3.  HealOps identifies the affected code.
4.  HealOps generates a patch and regression test.
5.  Docker runs the checks in isolation.
6.  HealOps creates a GitHub pull request if all required checks pass.

Once this works reliably, expand the provider ecosystem and dashboard.

------------------------------------------------------------------------

## Initial project decisions

  Decision                    MVP choice
  --------------------------- ---------------------------------------------
  Monitored application       CubeTimer
  First monitoring provider   Sentry
  First repository provider   GitHub
  First AI provider           OpenAI
  First execution provider    Docker
  Backend                     NestJS
  Database                    PostgreSQL + Prisma
  Queue                       BullMQ + Redis
  Initial language            TypeScript
  Autonomy                    Verified PR only; human merges
  Product structure           Separate CubeTimer and HealOps repositories
