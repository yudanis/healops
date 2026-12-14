# GitHub Repository Adapter Flow

The adapter in `packages/repositories/github` provides HealOps with read-only
access to an allowlisted GitHub repository. It implements the core
`RepositoryProvider` interface so the orchestrator can request source files and
recent commits without depending on GitHub directly.

The adapter is wired into the worker's diagnosis and patch-generation stages.
It supplies bounded source-file and commit context to the orchestrator, which
passes redacted, data-only context to the OpenAI adapter.

## Components

| Component | Responsibility |
| --- | --- |
| `GitHubRepositoryProvider` | Implements `getFile` and `getRecentCommits` |
| `RepositoryProvider` | Core interface consumed by the orchestrator |
| GitHub REST API | Source of repository contents and commit metadata |
| Environment config | Provides token, allowlist, API URL, and timeout |

Relevant files:

- `packages/repositories/github/src/github-repository-provider.ts`
- `packages/core/src/interfaces/repository-provider.ts`
- `packages/shared/src/configuration/index.ts`

## End-to-end flow

```mermaid
sequenceDiagram
    autonumber
    participant Caller as Orchestrator / caller
    participant GH as GitHubRepositoryProvider
    participant Guard as Validation and path guard
    participant API as GitHub REST API

    Caller->>GH: getFile(repository, path)
    GH->>Guard: Validate repository and normalize/encode path
    alt Repository or path rejected
        Guard-->>GH: Typed validation error
        GH-->>Caller: RepositoryNotAllowedError / InvalidRepositoryError / UnsafeRepositoryPathError
    else Repository and path accepted
        Guard-->>GH: Safe path
        GH->>API: GET /repos/{owner}/{repo}/contents/{path}?ref={ref}
        API-->>GH: HTTP response
        Note over GH: 404 -> null<br/>2xx -> validate, size-check, decode<br/>other -> typed API error
        GH-->>Caller: RepositoryFile, null, or typed error
    end
```

## `getFile` decision flow

```mermaid
flowchart TD
    A[getFile repository, path] --> B{Owner/name and<br/>allowlist valid?}
    B -- No --> C[Throw typed repository error]
    B -- Yes --> D[Normalize and URL-encode path]
    D --> E{Path safe?}
    E -- No --> F[Throw UnsafeRepositoryPathError]
    E -- Yes --> G[GET contents API]
    G --> H{HTTP status}
    H -- 404 --> I[Return null]
    H -- 403/429 rate limit --> J[Throw GitHubRateLimitError]
    H -- Other non-2xx --> K[Throw GitHubApiError]
    H -- 2xx --> L{File metadata valid?}
    L -- Not a file --> I
    L -- Over size limit --> M[Throw FileTooLargeError]
    L -- Valid file --> N{Base64 content?}
    N -- No --> I
    N -- Yes --> O[Decode UTF-8]
    O --> P[Return RepositoryFile]
```

The size check happens before decoding, so the adapter does not allocate an
unbounded file body. Files larger than the configured limit are rejected rather
than silently truncated.

## `getRecentCommits`

1. Validate the repository against the same allowlist.
2. Clamp the requested limit to `1..100`; invalid values fall back to `10`.
3. Call `GET /repos/{owner}/{repo}/commits?per_page={limit}&sha={ref}`.
4. Map each GitHub response item into the core `CommitInfo` shape:
   `sha`, `message`, `author`, `date`, and `url`.

The ref is sent as `sha`, because GitHub's commits endpoint uses `sha`, while
the contents endpoint uses `ref`.

## Request handling

All requests go through one private method:

- Uses `GET` only.
- Sends `Accept: application/vnd.github+json`,
  `X-GitHub-Api-Version: 2022-11-28`, and `User-Agent: healops`.
- Adds `Authorization: Bearer <token>` only when a token is configured.
- Applies an `AbortController` timeout. Aborted requests become
  `GitHubTimeoutError`.
- A 429 response, or a 403 with `x-ratelimit-remaining: 0`, becomes
  `GitHubRateLimitError` with the `Retry-After` value when present.
- Other non-success responses become `GitHubApiError` with the HTTP status.

## Security boundaries

- **Deny by default:** an empty allowlist denies every repository.
- **No model-selected repositories:** the caller passes a `RepositoryRef`, but
  the adapter independently validates it against configuration.
- **No network for rejected input:** allowlist, repository-shape, and path checks
  run before any HTTP request.
- **Read-only:** the adapter only reads files and commits. PR delivery is a
  separate `DeliveryProvider` concern; see
  [`n8n-pr-delivery.md`](./n8n-pr-delivery.md).
- **Path confinement:** absolute paths, Windows drive paths, NUL bytes, empty
  segments, `.` segments, and `..` segments are rejected.
- **Bounded work:** request timeout and maximum file size are configurable and
  validated at startup.
- **Untrusted data:** repository content is returned as data; it is never
  executed or interpreted as instructions by this adapter.
- **No secret logging:** the token is only placed in request headers and is not
  included in error messages.

## Current limitations

- No retries or backoff for transient GitHub failures.
- No multi-page commit retrieval beyond the 100-commit page limit.
- No caching.
- No branch validation or directory listing.
- PR creation is not part of this adapter; it is handled by a delivery provider.
- Non-file, unrecognized-encoding, and oversized responses are skipped rather
  than normalized into diagnosis/patch context.
- The live investigation path has not yet been verified with a real GitHub
  token.

## Testing

Tests inject a fake `fetch`, so no GitHub token or network access is required.
They cover:

- source-file decoding;
- missing files;
- allowlist enforcement;
- malformed repository references;
- path traversal and absolute paths;
- file-size limits;
- commit mapping and ref handling;
- rate-limit and API failures.

Run:

```bash
yarn workspace @healops/repository-github test
```
