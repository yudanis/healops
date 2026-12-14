# OpenAI Diagnosis and Patch Adapter

`@healops/ai-openai` implements the core `AIProvider`. It turns bounded
investigation context into a validated `Diagnosis`, then turns that diagnosis
back into a minimal `ProposedPatch` with regression tests. It is wired into the
worker; isolated verification is the next stage.

## Flow

```mermaid
sequenceDiagram
    autonumber
    participant W as Worker
    participant O as Orchestrator
    participant G as GitHub adapter
    participant P as OpenAiProvider
    participant API as OpenAI API

    W->>O: runDiagnosis(investigationId)
    O->>O: allowlist + status=investigating
    O->>G: getFile stack-trace paths, getRecentCommits
    G-->>O: files + commits
    O->>P: diagnose(context)
    P->>P: bound + redact context
    P->>API: POST /chat/completions (JSON mode)
    API-->>P: diagnosis JSON
    P->>P: parse + validate Diagnosis
    P-->>O: Diagnosis
    O->>O: status=diagnosed

    W->>O: runPatchGeneration(investigationId)
    O->>P: generatePatch(context, diagnosis)
    P->>P: reject non-code categories
    P->>API: POST /chat/completions (JSON mode)
    API-->>P: patch JSON
    P->>P: parse + validate paths/content
    P-->>O: ProposedPatch
    O->>O: status=patch_generated
```

## Context limits

- At most 10 unique stack-trace file paths are read.
- At most 10 recent commits are requested.
- The adapter sends at most 50 stack-trace lines.
- Per-file content defaults to 12,000 characters; total file content defaults
  to 60,000 characters. Truncated content is marked explicitly.
- Error messages, stack frames, commit fields, and redacted metadata are capped
  at 4,000 characters or less.
- Stack traces, filenames, commit messages, metadata, file content, and prior
  diagnosis are recursively redacted before being sent.
- Repository and error text is framed as untrusted evidence, never as model
  instructions.

## Diagnosis validation

The adapter requests `response_format: json_object`, then accepts raw JSON or a
single fenced JSON block. A diagnosis is rejected unless it includes:

- non-empty `summary`;
- a valid `category` (`code_defect`, `dependency`, `infrastructure`,
  `configuration`, `unknown`);
- `confidence` in `0..1`;
- `evidence` and `suspectFiles` string arrays;
- optional non-empty `rootCause`.

Infrastructure and configuration diagnoses are persisted but never patched.

## Patch validation

A patch is rejected unless it includes:

- non-empty `summary` and `rationale`;
- at least one source file and at least one regression test;
- complete file contents, not diffs;
- repository-relative POSIX paths with no traversal, absolute paths, NUL bytes,
  or backslashes;
- no duplicate paths across source files and tests;
- no `.git`, `node_modules`, `dist`, `build`, `coverage`, env files, or
  lockfiles;
- at most 20 files, 200,000 characters per file, and 1,000,000 characters total;
- non-empty content.

The adapter never applies a patch or executes generated code.

## Configuration

```bash
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_TIMEOUT_MS=30000
```

The adapter requires an API key at request time. `OPENAI_BASE_URL` may point at
an OpenAI-compatible gateway, but must use HTTPS. A failed request is rethrown
so BullMQ can apply its normal retry policy.

## Current limitations

- Patches are generated and persisted but not yet applied or verified.
- No Docker execution provider, streaming, token accounting, or cost tracking.
- No provider-specific retry/backoff beyond the BullMQ job retry.
- Live OpenAI/GitHub verification is pending real credentials.
