# n8n PR Delivery

HealOps can hand pull-request delivery to an external n8n workflow. This keeps
HealOps loosely coupled from the monitored app and from GitHub write
credentials:

- HealOps owns diagnosis, patch generation, and verification.
- n8n owns app-specific delivery: approvals, PR templates, reviewers, labels,
  and notifications.
- n8n holds the GitHub write token.
- HealOps receives only the resulting PR number and URL.

The integration is implemented by `@healops/delivery-n8n`, which implements the
core `DeliveryProvider` interface. It is not wired into the worker yet.

## Flow

```mermaid
sequenceDiagram
    autonumber
    participant Core as HealOps orchestrator
    participant Delivery as N8nDeliveryProvider
    participant N8n as n8n workflow
    participant GitHub as GitHub API
    participant Store as HealOps storage

    Core->>Delivery: createPullRequest(DeliveryRequest)
    Delivery->>Delivery: Serialize payload and HMAC-sign it
    Delivery->>N8n: POST signed webhook
    N8n->>N8n: Verify signature and idempotency key
    N8n->>GitHub: Create branch, commits, and pull request
    GitHub-->>N8n: PR number and URL
    N8n-->>Delivery: { number, url }
    Delivery-->>Core: PullRequest
    Core->>Store: Save pull_request_created status and PR result
```

## Webhook contract

`N8nDeliveryProvider` sends:

```http
POST <N8N_WEBHOOK_URL>
Content-Type: application/json
User-Agent: healops
X-HealOps-Event: pull_request.requested
X-HealOps-Delivery-Id: <idempotencyKey>
X-HealOps-Signature: <hex HMAC-SHA256 of the exact raw body>
```

The body is:

```json
{
  "version": 1,
  "event": "pull_request.requested",
  "investigationId": "inv-1",
  "idempotencyKey": "inv-1",
  "repository": {
    "owner": "yudanis",
    "name": "cubetimer",
    "ref": "main"
  },
  "baseBranch": "main",
  "headBranch": "healops/fix-inv-1",
  "title": "HealOps: ...",
  "body": "Diagnosis and verification details",
  "changes": [
    {
      "path": "apps/api/src/example.ts",
      "content": "export const fixed = true;\n"
    }
  ],
  "commitMessage": "fix: ..."
}
```

The workflow must return a JSON object:

```json
{
  "number": 42,
  "url": "https://github.com/yudanis/cubetimer/pull/42"
}
```

Any non-2xx response, timeout, invalid JSON, or missing `number`/`url` is treated
as a delivery failure. The adapter does not retry automatically.

## Verifying the signature in n8n

In a Code node, preserve the raw request body and compute:

```js
const crypto = require("crypto");

const expected = crypto
  .createHmac("sha256", $env.N8N_WEBHOOK_SECRET)
  .update($json.rawBody)
  .digest("hex");

if (expected !== $json.headers["x-healops-signature"]) {
  throw new Error("Invalid HealOps signature");
}
```

Do not parse and re-stringify the body before verification. HMAC is calculated
over the exact bytes sent by HealOps.

## Suggested n8n workflow

1. **Webhook** node: accept `POST` and expose the raw body and headers.
2. **Code** node: verify the HMAC signature.
3. **Idempotency check**: use the `X-HealOps-Delivery-Id` header with n8n static
   data, Redis, or your database.
4. **GitHub** node or HTTP Request nodes:
   - create the branch from `baseBranch`;
   - write `changes`;
   - create the commit(s);
   - open the pull request.
5. **Respond to Webhook** node: return `{ "number": ..., "url": ... }`.

Keep the workflow synchronous for the current adapter. If the workflow needs
human approval, the adapter must be extended with an accepted/callback flow.

## Configuration

```dotenv
DELIVERY_PROVIDER=n8n
N8N_WEBHOOK_URL=https://your-n8n.example/webhook/healops-pr
N8N_WEBHOOK_SECRET=replace-with-a-real-secret
N8N_TIMEOUT_MS=10000
```

`DELIVERY_PROVIDER` defaults to `unavailable`. When set to `n8n`, both the
webhook URL and secret are required. Production requires an HTTPS URL.

## Security invariants

- n8n validates the HMAC before doing any GitHub write.
- The idempotency key prevents duplicate PRs on retries.
- The workflow must use a repository allowlist; HealOps payloads are not
  permission to write to arbitrary repositories.
- The GitHub token belongs in n8n credentials, not in HealOps or the webhook
  payload.
- n8n must never auto-merge or deploy.
- Human approval remains required for write operations.
- n8n must not execute repository code from the payload.

## Current limitations

- Not wired into the worker yet.
- Synchronous request/response only; no approval callback or async delivery.
- No automatic retries or dead-letter handling.
- No direct GitHub delivery provider yet.
- `RepositoryProvider` is now read-only; delivery is a separate interface.
