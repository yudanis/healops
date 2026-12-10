import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

import type { DeliveryRequest } from "@healops/core";

import {
  N8nConfigurationError,
  N8nDeliveryProvider,
  N8nInvalidResponseError,
  N8nResponseError,
  N8nTimeoutError,
  type N8nFetch,
} from "../src";

const secret = "n8n-test-secret";
const webhookUrl = "http://localhost:5678/webhook/healops-pr";

const request: DeliveryRequest = {
  investigationId: "inv-1",
  idempotencyKey: "inv-1",
  repository: { owner: "acme", name: "cubetimer", ref: "main" },
  baseBranch: "main",
  headBranch: "healops/fix-inv-1",
  title: "HealOps: fix timer race",
  body: "Diagnosis and verification details",
  changes: [{ path: "src/timer.ts", content: "export const fixed = true;\n" }],
  commitMessage: "fix: guard timer race",
};

interface CapturedRequest {
  url: string;
  init?: RequestInit;
}

function captureFetch(
  response: Response,
): { fetch: N8nFetch; calls: CapturedRequest[] } {
  const calls: CapturedRequest[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return response;
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createProvider(fetch: N8nFetch, overrides = {}) {
  return new N8nDeliveryProvider({
    webhookUrl,
    secret,
    fetch,
    ...overrides,
  });
}

describe("N8nDeliveryProvider", () => {
  it("posts a signed, versioned delivery request", async () => {
    const { fetch, calls } = captureFetch(
      jsonResponse({ number: 42, url: "https://github.com/acme/cubetimer/pull/42" }),
    );
    const provider = createProvider(fetch);

    const result = await provider.createPullRequest(request);

    assert.deepEqual(result, {
      number: 42,
      url: "https://github.com/acme/cubetimer/pull/42",
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, webhookUrl);
    assert.equal(calls[0].init?.method, "POST");

    const headers = calls[0].init?.headers as Record<string, string>;
    const body = calls[0].init?.body as string;
    assert.equal(headers["content-type"], "application/json");
    assert.equal(headers["x-healops-event"], "pull_request.requested");
    assert.equal(headers["x-healops-delivery-id"], "inv-1");
    assert.equal(
      headers["x-healops-signature"],
      createHmac("sha256", secret).update(body).digest("hex"),
    );

    const payload = JSON.parse(body) as Record<string, unknown>;
    assert.equal(payload.version, 1);
    assert.equal(payload.event, "pull_request.requested");
    assert.equal(payload.investigationId, "inv-1");
    assert.equal(payload.idempotencyKey, "inv-1");
    assert.deepEqual(payload.repository, request.repository);
    assert.deepEqual(payload.changes, request.changes);
  });

  it("rejects non-success responses without leaking the body", async () => {
    const { fetch } = captureFetch(
      new Response("upstream secret", { status: 500 }),
    );
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.createPullRequest(request),
      (error) =>
        error instanceof N8nResponseError &&
        error.status === 500 &&
        !error.message.includes("upstream secret"),
    );
  });

  it("rejects invalid JSON responses", async () => {
    const { fetch } = captureFetch(new Response("not-json", { status: 200 }));
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.createPullRequest(request),
      N8nInvalidResponseError,
    );
  });

  it("rejects responses without a PR number and URL", async () => {
    const { fetch } = captureFetch(jsonResponse({ number: 1 }));
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.createPullRequest(request),
      /must return \{ number, url \}/,
    );
  });

  it("times out slow webhook calls", async () => {
    const fetch: N8nFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const provider = createProvider(fetch, { timeoutMs: 5 });

    await assert.rejects(
      () => provider.createPullRequest(request),
      N8nTimeoutError,
    );
  });

  it("validates constructor configuration", () => {
    assert.throws(
      () =>
        new N8nDeliveryProvider({
          webhookUrl,
          secret: " ",
          fetch: async () => jsonResponse({}),
        }),
      N8nConfigurationError,
    );

    assert.throws(
      () =>
        new N8nDeliveryProvider({
          webhookUrl: "ftp://example.test/hook",
          secret,
          fetch: async () => jsonResponse({}),
        }),
      N8nConfigurationError,
    );
  });
});
