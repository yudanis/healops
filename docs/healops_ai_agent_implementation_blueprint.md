# HealOps --- AI Agent Implementation Blueprint

**Repository:** `healops`\
**First monitored application:** `cubetimer`\
**MVP autonomy:** Create verified GitHub pull requests for human review.
Never auto-merge or deploy.

## 1. Mission

Build HealOps, a modular AI-powered software maintenance engine. It
receives application errors, investigates relevant source code, proposes
a minimal repair and regression test, verifies the patch in an isolated
environment, and creates a GitHub pull request.

The first demonstration uses CubeTimer, a separate Rubik's Cube timer
application monitored by Sentry.

**Core workflow:** Sentry detects an error → HealOps receives and
normalizes the event → investigates the repository → generates a patch
and regression test → verifies in an isolated environment → creates a
GitHub PR for human review.

HealOps core must not be coupled to Sentry, GitHub, OpenAI, Docker,
NestJS, or CubeTimer.

## 2. Instructions for the AI coding agent

Treat this document as the MVP engineering specification.

Before coding: 1. Inspect the repository, existing structure, tooling,
conventions, docs, and tests. 2. Report the current state, missing
prerequisites, and architecture conflicts. 3. Propose a small,
incremental implementation plan. 4. Implement only the next milestone;
do not attempt the whole specification in one pass.

While coding: - Preserve working code and existing conventions unless
there is a clear reason to change them. - Keep the core
framework-independent TypeScript. - Use dependency inversion: core
depends on interfaces; adapters implement them. - Validate external
inputs at system boundaries. - Treat webhook payloads, stack traces,
repository files, issue text, and model output as untrusted. - Never
expose secrets in prompts, logs, patches, or artifacts. - Never execute
repository code in the API process or worker host. - Use isolated
execution with explicit resource limits. - Make jobs idempotent where
practical. - Persist state transitions and useful audit records. - Use
bounded retries, timeouts, and explicit failure states. - Add tests and
update documentation for each capability. - Do not claim a feature is
complete unless it is implemented and verified. - If credentials are
unavailable, implement a clear adapter boundary and fake provider for
tests. Do not invent credentials or pretend an external integration
works.

## 3. MVP scope

### In scope

-   Sentry webhook integration and authenticity verification.
-   Provider-independent normalized error events.
-   Event persistence and deduplication.
-   BullMQ background jobs.
-   GitHub repository access behind an interface.
-   OpenAI implementation behind an AI interface.
-   Source-code investigation and structured diagnosis.
-   Patch and regression-test generation.
-   Isolated Docker verification.
-   GitHub branch, commit, and PR creation.
-   Basic investigation status visibility and audit trail.

### Out of scope

-   Automatic merge, deployment, or rollback.
-   Multiple languages in the first release.
-   Dynamic plugin marketplace.
-   Sophisticated vector indexing or repository-wide RAG.
-   Autonomous infrastructure changes.
-   Claims that an AI-generated fix is guaranteed correct.

## 4. System architecture

``` mermaid
flowchart TB
    subgraph APP["CubeTimer — monitored application"]
        WEB["Next.js frontend"]
        API["NestJS API"]
        DB[("CubeTimer PostgreSQL")]
        SDK["Sentry SDK"]
        WEB --> API
        API --> DB
        API --> SDK
    end

    SDK -->|"Signed error webhook"| WEBHOOK

    subgraph HO["HealOps — maintenance platform"]
        WEBHOOK["Webhook API"]
        QUEUE[("BullMQ + Redis")]
        CORE["Framework-independent core"]
        AI["AI provider adapter"]
        REPO["Repository provider adapter"]
        RUNNER["Execution provider adapter"]
        DATA[("HealOps PostgreSQL")]
        WEBHOOK --> QUEUE
        QUEUE --> CORE
        CORE <--> AI
        CORE <--> REPO
        CORE <--> RUNNER
        CORE --> DATA
    end

    REPO --> PR["GitHub pull request"]
    PR --> HUMAN["Developer review and merge"]
```

### Responsibilities

  -----------------------------------------------------------------------
  Component                           Responsibility
  ----------------------------------- -----------------------------------
  CubeTimer                           Separate application used to
                                      generate realistic test errors

  Sentry                              Capture and report application
                                      exceptions

  Webhook API                         Authenticate, validate, normalize,
                                      persist, and enqueue events

  Queue/worker                        Process investigations
                                      asynchronously

  Core engine                         Orchestrate investigation,
                                      patching, verification, and
                                      delivery

  AI adapter                          Diagnose errors and propose code
                                      changes

  Repository adapter                  Retrieve source context and create
                                      branches/PRs

  Execution adapter                   Run checks in an isolated workspace

  Database                            Persist projects, events,
                                      investigations, attempts, and
                                      outcomes

  Dashboard                           Display errors, investigations,
                                      verification, and PRs
  -----------------------------------------------------------------------

## 5. End-to-end workflow

``` mermaid
flowchart TD
    A["Application error occurs"] --> B["Sentry captures event"]
    B --> C["HealOps webhook receives event"]
    C --> D{"Webhook authentic?"}
    D -->|No| X["Reject request"]
    D -->|Yes| E["Validate and normalize"]
    E --> F["Persist and deduplicate"]
    F --> G{"Already processed?"}
    G -->|Yes| H["Update occurrence metadata / stop duplicate job"]
    G -->|No| I["Enqueue investigation"]
    I --> J["Load configured project and repository"]
    J --> K["Retrieve stack trace and source context"]
    K --> L["AI produces evidence-based diagnosis"]
    L --> M{"Actionable code defect?"}
    M -->|No| N["Classify and report; no patch"]
    M -->|Yes| O["Generate minimal patch and regression test"]
    O --> P["Create isolated execution workspace"]
    P --> Q["Apply patch and run checks"]
    Q --> R{"Verification passed?"}
    R -->|No| S{"Retry available?"}
    S -->|Yes| L
    S -->|No| T["Mark failed and report"]
    R -->|Yes| U["Create branch and commit"]
    U --> V["Create GitHub pull request"]
    V --> W["Ready for human review"]
```

### Workflow requirements

**A. Receive webhook** - Use a dedicated Sentry webhook endpoint. -
Verify authenticity using Sentry's documented mechanism. - Validate
payload shape. - Reject invalid requests. - Resolve project/repository
from trusted HealOps configuration, not arbitrary webhook-supplied
URLs. - Avoid logging secrets or sensitive payloads.

**B. Normalize and deduplicate** - Convert provider payloads into the
internal event contract below. - Use stable provider event IDs where
available. - Use fingerprints to group recurring occurrences without
losing occurrence counts or timestamps. - Do not enqueue unlimited
duplicate investigations.

**C. Load project context** Resolve a configured project mapping that
defines monitoring project, repository, allowed base branch,
runtime/test commands, execution limits, AI configuration, and autonomy
policy. Never let an incoming webhook choose arbitrary repositories or
shell commands.

**D. Investigate** Gather exception type/message, stack trace, relevant
source files, related types/services/schemas/tests, and commit/release
context where available. Return an evidence-based diagnosis. Classify
infrastructure, configuration, dependency, and transient
external-service failures instead of forcing code changes. If evidence
is insufficient, mark the result inconclusive.

**E. Generate patch** Produce a minimal patch, root-cause explanation,
regression tests, risks, assumptions, and expected changed files. Reject
malformed diffs, paths outside the repository, and changes prohibited by
project policy.

**F. Verify** 1. Check out the configured commit. 2. Apply the patch. 3.
Install dependencies through a controlled process. 4. Run configured
lint/format checks. 5. Run type checking/build. 6. Run existing tests.
7. Run regression tests. 8. Capture exit codes and bounded logs. 9.
Destroy the workspace.

Use explicit CPU, memory, disk, process, and time limits. Disable
network access by default or restrict it to approved dependency sources.
Never mount the Docker host socket into an untrusted workload. Never
expose host secrets.

**G. Retry** - Default to at most two repair attempts after the initial
attempt. - Give the next attempt relevant prior failure summaries and
test output. - Stop on timeout, policy violation, unsafe patch, or
exhausted retries. - Persist attempts separately.

**H. Create PR** Only after all required checks pass: create a repair
branch, commit patch/tests, and open a PR against the configured base
branch. Include the original error reference, diagnosis, changed files,
verification results, limitations, and HealOps investigation link. Never
merge or deploy automatically.

## 6. Core domain contracts

These are starting contracts; refine them to fit the implementation
without coupling them to external providers.

``` typescript
export interface NormalizedErrorEvent {
  provider: string;
  externalEventId: string;
  projectId: string;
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

export interface Diagnosis {
  category:
    | 'application_bug'
    | 'infrastructure'
    | 'configuration'
    | 'dependency'
    | 'external_service'
    | 'unknown';
  summary: string;
  rootCause: string;
  evidence: string[];
  affectedFiles: string[];
  confidence: number;
  actionable: boolean;
  risks: string[];
}

export interface ProposedPatch {
  summary: string;
  unifiedDiff: string;
  changedFiles: string[];
  regressionTestPlan: string[];
  risks: string[];
}

export interface VerificationCheck {
  name: string;
  passed: boolean;
  exitCode?: number;
  summary: string;
  logArtifactId?: string;
}

export interface VerificationResult {
  passed: boolean;
  checks: VerificationCheck[];
  startedAt: Date;
  completedAt: Date;
}

export interface PullRequestResult {
  provider: string;
  url: string;
  branchName: string;
  commitSha: string;
}
```

## 7. Provider interfaces

Define interfaces in the core package and implementations in adapter
packages.

``` typescript
export interface MonitoringProvider {
  getName(): string;
  verifyWebhook(
    payload: unknown,
    headers: Record<string, string>,
  ): Promise<boolean>;
  normalizeEvent(payload: unknown): Promise<NormalizedErrorEvent>;
}

export interface RepositoryProvider {
  getName(): string;
  getRepositoryContext(input: RepositoryContextInput): Promise<RepositoryContext>;
  createBranch(input: CreateBranchInput): Promise<string>;
  commitChanges(input: CommitChangesInput): Promise<string>;
  createPullRequest(input: CreatePullRequestInput): Promise<PullRequestResult>;
}

export interface AIProvider {
  getName(): string;
  diagnose(input: InvestigationInput): Promise<Diagnosis>;
  generatePatch(input: PatchGenerationInput): Promise<ProposedPatch>;
  repairPatch?(input: PatchRepairInput): Promise<ProposedPatch>;
}

export interface ExecutionProvider {
  getName(): string;
  verify(input: VerificationInput): Promise<VerificationResult>;
}
```

Adjust signatures to real domain types. Do not pass unrestricted shell
commands or arbitrary paths through these interfaces.

Initial adapters:

  Interface            Initial adapter
  -------------------- -----------------
  MonitoringProvider   Sentry
  RepositoryProvider   GitHub
  AIProvider           OpenAI
  ExecutionProvider    Docker

Use fake adapters for unit/integration tests so the core can run without
external credentials.

## 8. Suggested repository structure

``` text
healops/
├── apps/
│   ├── api/
│   ├── worker/
│   └── dashboard/
├── packages/
│   ├── core/
│   │   └── src/
│   │       ├── contracts/
│   │       ├── orchestrator/
│   │       ├── pipeline/
│   │       └── policies/
│   ├── monitoring/sentry/
│   ├── repositories/github/
│   ├── ai/openai/
│   ├── execution/docker/
│   └── shared/
├── infrastructure/
│   ├── docker/
│   └── database/
├── docs/
│   ├── architecture.md
│   ├── workflow.md
│   ├── security.md
│   └── decisions/
├── .env.example
├── README.md
└── package.json
```

Keep CubeTimer in a separate repository:

``` text
cubetimer/
├── apps/
│   ├── web/
│   └── api/
├── packages/shared/
├── prisma/
└── docker-compose.yml
```

Use static provider registration initially. Dynamic plugin discovery can
come later.

## 9. Suggested persistence model

Initial entities:

-   **Project:** configured application/repository and policies.
-   **Integration:** provider type, project association, encrypted
    credential/reference, status.
-   **ErrorEvent:** normalized incoming event and provider identifiers.
-   **Investigation:** one repair workflow for an event/fingerprint.
-   **InvestigationAttempt:** each diagnosis/patch/repair attempt.
-   **PatchArtifact:** patch metadata and secure artifact reference.
-   **VerificationRun:** checks, outcomes, bounded logs, timestamps.
-   **PullRequest:** PR URL, branch, commit SHA, status.
-   **AuditLog:** security- and workflow-relevant actions.

Scope queries by project from the beginning. Never store plaintext
access tokens in ordinary records or logs.

## 10. Investigation state machine

``` mermaid
stateDiagram-v2
    [*] --> received
    received --> queued
    queued --> investigating
    investigating --> diagnosed
    investigating --> rejected
    diagnosed --> patch_generated
    patch_generated --> verifying
    verifying --> verification_failed
    verification_failed --> investigating: retry available
    verification_failed --> rejected: retries exhausted
    verifying --> ready_for_review
    ready_for_review --> pull_request_created
    pull_request_created --> [*]
    rejected --> [*]
```

Additional operational states such as `cancelled`, `timed_out`, or
`needs_configuration` may be added. Validate transitions; never silently
mark a failed run successful.

## 11. CubeTimer test application

Build a small, usable Rubik's Cube timer: - Scramble
display/generation. - Spacebar start/stop. - Solve history. - Ao5 and
Ao12. - DNF and +2 penalties. - Personal best/session statistics.

Use a dedicated test environment and branch for intentional defects.

  -----------------------------------------------------------------------
  Scenario                Intentional defect      Expected behavior
  ----------------------- ----------------------- -----------------------
  Duplicate solve         Unhandled unique        Propose safe conflict
                          constraint              handling

  Null session            Unsafe null access      Add handling and
                                                  regression test

  Timer state             Incorrect state         Reproduce with
                          transition              deterministic tests

  Ao5                     Incorrect average       Detect with
                          calculation             assertion/synthetic
                                                  check

  Scramble                Invalid scramble output Add validation and
                                                  tests

  External timeout        Unhandled API timeout   Classify dependency
                                                  resilience issue
  -----------------------------------------------------------------------

Sentry does not detect every logical bug. Use tests, assertions, and
synthetic checks for incorrect-but-successful responses. Never introduce
intentional bugs into real production.

## 12. Security and operational guardrails

These are MVP requirements: - Verify webhook authenticity. - Use
least-privilege GitHub permissions and repository allowlists. - Keep
credentials out of prompts, logs, patches, and artifacts. - Treat
external content and repository files as untrusted. - Defend against
prompt injection; repository content cannot override system policy. -
Validate model-generated paths and diffs. - Run code only in disposable
isolated environments. - Restrict network egress by default. - Apply
CPU, memory, disk, process, and time limits. - Never mount the host
Docker socket into untrusted workloads. - Never execute generated code
in API/worker processes. - Maintain an audit trail with secret
redaction. - Require human review before merge. - Do not deploy or
mutate production infrastructure. - Enforce project-level authorization
and policy.

## 13. Implementation milestones

### Milestone 1 --- Foundation

-   Inspect and document existing repository conventions.
-   Set up TypeScript monorepo and package tooling.
-   Create core contracts and minimal orchestrator.
-   Set up API, worker, PostgreSQL, and Redis.
-   Add configuration validation and structured logging.
-   Add unit tests with fake providers.

**Acceptance:** starts locally; core tests pass without external
services.

### Milestone 2 --- Sentry ingestion

-   Implement webhook endpoint and authenticity verification.
-   Validate and normalize payload.
-   Persist and deduplicate events.
-   Enqueue BullMQ jobs.

**Acceptance:** a test event is persisted and enqueued.

### Milestone 3 --- Repository and AI investigation

-   Implement GitHub read-only access.
-   Retrieve relevant commit and source context.
-   Implement OpenAI adapter.
-   Produce structured diagnosis with evidence.
-   Classify non-code issues without forcing a patch.

**Acceptance:** known test error yields a grounded diagnosis.

### Milestone 4 --- Patch generation

-   Generate minimal patch and regression test plan.
-   Validate diff and changed paths.
-   Store patch artifact.
-   Add bounded repair attempts.

**Acceptance:** patch applies in a test workspace.

### Milestone 5 --- Isolated verification

-   Implement disposable Docker execution.
-   Configure resource/network restrictions.
-   Run checks and capture bounded logs.
-   Persist results.
-   Ensure failed verification blocks PR creation.

**Acceptance:** passing patch proceeds; failing patch is rejected.

### Milestone 6 --- GitHub PR delivery

-   Create branch and commit.
-   Create PR with diagnosis and verification summary.
-   Store PR URL and commit SHA.
-   Enforce human-only merge.

**Acceptance:** verified patch creates a PR; no automatic merge/deploy
path exists.

### Milestone 7 --- Dashboard and demo

-   Display projects and integrations.
-   Display errors and investigation states.
-   Display diagnosis, patches, verification, PR, and audit history.
-   Run the complete workflow against CubeTimer.

**Acceptance:** demonstrate a fresh test error flowing from Sentry to a
GitHub PR.

## 14. Observability and failure handling

Track webhook accepted/rejected counts, queue depth/age, investigation
duration, AI latency/failures, repository API failures/rate limits,
execution duration/timeouts, verification pass/fail rate, PR creation
failures, retries, and terminal failure reasons.

Carry a correlation ID through API logs, queue jobs, provider calls,
execution, and artifacts.

Use bounded retries with backoff for transient failures. Do not retry
authentication errors or policy violations indefinitely. Make webhook
processing idempotent.

## 15. MVP success criteria

The MVP is complete when: 1. A real Sentry webhook is authenticated. 2.
The event is normalized, persisted, and deduplicated. 3. The configured
repository and commit are selected. 4. Diagnosis references relevant
code evidence. 5. A minimal patch and regression test are generated. 6.
The patch runs in an isolated environment. 7. Checks produce recorded
results. 8. Failed checks prevent PR creation. 9. Passing checks create
a GitHub PR. 10. A developer can inspect diagnosis, patch, logs, and PR.
11. No automatic merge or deployment occurs. 12. The workflow is
auditable and failures are visible.

Measure diagnosis accuracy, patch application rate, verification pass
rate, human PR acceptance, false-positive repair attempts, time to
proposed PR, and developer time saved.

## 16. First task for the coding agent

Do not implement the whole specification in one response.

1.  Inspect the current `healops` repository.
2.  Report its structure, conventions, and current implementation state.
3.  Identify missing prerequisites and architecture conflicts.
4.  Propose a sequence of small implementation steps.
5.  Implement **Milestone 1 only**, unless the repository is already
    beyond it.
6.  Run tests and report exact results.
7.  Update documentation to reflect what actually exists.

Do not create fake integrations that claim to contact Sentry, GitHub,
OpenAI, or Docker. Use clearly named fakes/mocks in tests and implement
real adapters only with documented API behavior and configured
credentials.

The first vertical slice after the foundation should be:

> A test error event enters the HealOps API, is normalized and stored,
> enters BullMQ, and is processed by a worker using fake providers in an
> automated integration test.

This proves the event pipeline before introducing external services and
autonomous code execution.
