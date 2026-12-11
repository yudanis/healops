# OpenAI Diagnosis Adapter

`@healops/ai-openai` implements the core `AIProvider` for the diagnosis stage.
It turns bounded investigation context into a validated `Diagnosis` and is
wired into the worker. Patch generation is deliberately not implemented yet.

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
    API-->>P: content
    P->>P: strip fences, parse, validate Diagnosis
    P-->>O: Diagnosis
    O->>O: status=diagnosed
```

## Context limits

- At most 10 unique stack-trace file paths are read.
- At most 10 recent commits are requested.
- The adapter sends at most 50 stack-trace lines.
- Per-file content defaults to 12,000 characters; total file content defaults
  to 60,000 characters. Truncated content is marked explicitly.
- Error messages, stack frames, commit fields, and redacted metadata are capped
  at 4,000 characters or less.
- Stack traces, filenames, commit messages, metadata, and file content are
  recursively redacted before being sent.
- Repository and error text is framed as untrusted evidence, never as model
  instructions.

## Response validation

The adapter requests `response_format: json_object`, then accepts raw JSON or a
single fenced JSON block. A response is rejected unless it includes:

- non-empty `summary`;
- a valid `category` (`code_defect`, `dependency`, `infrastructure`,
  `configuration`, `unknown`);
- `confidence` in `0..1`;
- `evidence` and `suspectFiles` string arrays;
- optional non-empty `rootCause`.

Typed errors distinguish configuration, timeout, provider API, and invalid
response failures. Provider response bodies are not copied into errors or logs.

## Configuration

```bash
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_TIMEOUT_MS=30000
```

The adapter requires an API key at request time. `OPENAI_BASE_URL` may point at
an OpenAI-compatible gateway, but must use HTTPS. The worker records a failed
diagnosis and rethrows so BullMQ can apply its normal retry policy.

## Current limitations

- `generatePatch()` throws `OpenAiNotImplementedError`.
- No streaming, token accounting, or cost tracking.
- No provider-specific retry/backoff beyond the BullMQ job retry.
- Live OpenAI/GitHub verification is pending real credentials.
