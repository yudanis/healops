import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  Diagnosis,
  InvestigationContext,
  ProposedPatch,
} from "@healops/core";

import {
  OpenAiApiError,
  OpenAiConfigurationError,
  OpenAiInvalidResponseError,
  OpenAiProvider,
  OpenAiTimeoutError,
  type OpenAiFetch,
} from "../src";

const context: InvestigationContext = {
  event: {
    provider: "sentry",
    externalEventId: "event-1",
    projectId: "cubetimer-server",
    repositoryId: "acme/cubetimer",
    message: "TypeError: cannot read properties of undefined",
    exceptionType: "TypeError",
    stackTrace: ["at handler (apps/api/src/service.ts:10:2)"],
    fingerprint: "sentry:event-1",
    environment: "production",
    release: "cubetimer@0.1.0",
    metadata: { token: "super-secret" },
  },
  files: [
    {
      path: "apps/api/src/service.ts",
      content: "export function handler(session) { return session.id; }\n",
    },
  ],
  commits: [
    {
      sha: "abc123",
      message: "Change session handling",
      author: "Yudanis",
      date: "2026-01-01T00:00:00.000Z",
    },
  ],
};

interface CapturedRequest {
  url: string;
  init?: RequestInit;
}

function captureFetch(
  response: Response,
): { fetch: OpenAiFetch; calls: CapturedRequest[] } {
  const calls: CapturedRequest[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return response;
    },
  };
}

function completionResponse(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );
}

function createProvider(fetch: OpenAiFetch, overrides = {}) {
  return new OpenAiProvider({
    apiKey: "test-key",
    model: "gpt-test",
    baseUrl: "https://openai.example.test/v1",
    fetch,
    ...overrides,
  });
}

const validDiagnosis: Diagnosis = {
  summary: "Guard a nullable session",
  category: "code_defect",
  confidence: 0.91,
  evidence: ["The stack trace points at service.ts"],
  suspectFiles: ["apps/api/src/service.ts"],
  rootCause: "The handler dereferences a missing session",
};

const validPatch: ProposedPatch = {
  summary: "Handle a missing session",
  rationale: "Return a controlled error instead of dereferencing undefined.",
  files: [
    {
      path: "apps/api/src/service.ts",
      content:
        "export function handler(session) {\n  if (!session) throw new Error(\"missing session\");\n  return session.id;\n}\n",
    },
  ],
  regressionTests: [
    {
      path: "apps/api/src/service.test.ts",
      content:
        "import { test } from \"node:test\";\nimport assert from \"node:assert/strict\";\nimport { handler } from \"./service\";\n\ntest(\"rejects a missing session\", () => {\n  assert.throws(() => handler(undefined));\n});\n",
    },
  ],
};

describe("OpenAiProvider.diagnose", () => {
  it("sends bounded redacted context and parses a structured diagnosis", async () => {
    const { fetch, calls } = captureFetch(
      completionResponse(JSON.stringify(validDiagnosis)),
    );
    const provider = createProvider(fetch);

    const diagnosis = await provider.diagnose(context);

    assert.deepEqual(diagnosis, validDiagnosis);
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/v1/chat/completions");

    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers.authorization, "Bearer test-key");

    const body = JSON.parse(calls[0].init?.body as string) as {
      model: string;
      response_format: { type: string };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(body.model, "gpt-test");
    assert.equal(body.response_format.type, "json_object");
    assert.match(body.messages[0].content, /untrusted data/i);
    assert.match(body.messages[1].content, /src\/service\.ts/);
    assert.match(body.messages[1].content, /abc123/);
    assert.doesNotMatch(body.messages[1].content, /super-secret/);
    assert.match(body.messages[1].content, /\[REDACTED\]/);
  });

  it("accepts a fenced JSON diagnosis", async () => {
    const { fetch } = captureFetch(
      completionResponse("```json\n" + JSON.stringify(validDiagnosis) + "\n```"),
    );
    const provider = createProvider(fetch);

    const diagnosis = await provider.diagnose(context);

    assert.equal(diagnosis.summary, validDiagnosis.summary);
  });

  it("rejects invalid JSON and invalid diagnosis shapes", async () => {
    const invalidJson = createProvider(
      captureFetch(completionResponse("not-json")).fetch,
    );
    await assert.rejects(
      () => invalidJson.diagnose(context),
      OpenAiInvalidResponseError,
    );

    const invalidShape = createProvider(
      captureFetch(completionResponse(JSON.stringify({ summary: "only" })))
        .fetch,
    );
    await assert.rejects(
      () => invalidShape.diagnose(context),
      OpenAiInvalidResponseError,
    );
  });

  it("requires an API key", async () => {
    const provider = createProvider(
      captureFetch(completionResponse("{}")).fetch,
      { apiKey: "" },
    );

    await assert.rejects(
      () => provider.diagnose(context),
      OpenAiConfigurationError,
    );
  });

  it("wraps API failures without leaking response bodies", async () => {
    const provider = createProvider(
      captureFetch(
        new Response("provider secret", { status: 401 }),
      ).fetch,
    );

    await assert.rejects(
      () => provider.diagnose(context),
      (error) =>
        error instanceof OpenAiApiError &&
        error.status === 401 &&
        !error.message.includes("provider secret"),
    );
  });

  it("times out slow calls", async () => {
    const fetch: OpenAiFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const provider = createProvider(fetch, { timeoutMs: 5 });

    await assert.rejects(
      () => provider.diagnose(context),
      OpenAiTimeoutError,
    );
  });

});

describe("OpenAiProvider.generatePatch", () => {
  const patchContext = { ...context, diagnosis: validDiagnosis };

  it("returns complete file contents and a regression test", async () => {
    const { fetch, calls } = captureFetch(
      completionResponse(JSON.stringify(validPatch)),
    );
    const provider = createProvider(fetch);

    const patch = await provider.generatePatch(patchContext);

    assert.deepEqual(patch, validPatch);
    assert.equal(calls.length, 1);

    const body = JSON.parse(calls[0].init?.body as string) as {
      response_format: { type: string };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(body.response_format.type, "json_object");
    assert.match(body.messages[0].content, /smallest root-cause fix/i);
    assert.match(body.messages[1].content, /Guard a nullable session/);
    assert.match(body.messages[1].content, /complete file contents/i);
    assert.match(body.messages[1].content, /\[REDACTED\]/);
    assert.doesNotMatch(body.messages[1].content, /super-secret/);
  });

  it("accepts a fenced JSON patch", async () => {
    const { fetch } = captureFetch(
      completionResponse(
        "```json\n" + JSON.stringify(validPatch) + "\n```",
      ),
    );
    const provider = createProvider(fetch);

    const patch = await provider.generatePatch(patchContext);

    assert.equal(patch.summary, validPatch.summary);
  });

  it("requires at least one source file and one regression test", async () => {
    const provider = createProvider(
      captureFetch(
        completionResponse(
          JSON.stringify({ ...validPatch, regressionTests: [] }),
        ),
      ).fetch,
    );

    await assert.rejects(
      () => provider.generatePatch(patchContext),
      OpenAiInvalidResponseError,
    );
  });

  it("rejects unsafe and duplicate paths", async () => {
    for (const path of [
      "../secret.ts",
      "/etc/passwd",
      "C:\\secret.ts",
      ".env",
      "node_modules/pkg/index.js",
      "yarn.lock",
    ]) {
      const provider = createProvider(
        captureFetch(
          completionResponse(
            JSON.stringify({
              ...validPatch,
              files: [{ path, content: "test" }],
            }),
          ),
        ).fetch,
      );
      await assert.rejects(
        () => provider.generatePatch(patchContext),
        OpenAiInvalidResponseError,
      );
    }

    const duplicate = createProvider(
      captureFetch(
        completionResponse(
          JSON.stringify({
            ...validPatch,
            regressionTests: [
              { ...validPatch.regressionTests[0], path: "apps/api/src/service.ts" },
            ],
          }),
        ),
      ).fetch,
    );
    await assert.rejects(
      () => duplicate.generatePatch(patchContext),
      OpenAiInvalidResponseError,
    );
  });

  it("rejects oversized file content", async () => {
    const provider = createProvider(
      captureFetch(
        completionResponse(
          JSON.stringify({
            ...validPatch,
            files: [
              {
                path: "apps/api/src/service.ts",
                content: "x".repeat(200_001),
              },
            ],
          }),
        ),
      ).fetch,
    );

    await assert.rejects(
      () => provider.generatePatch(patchContext),
      OpenAiInvalidResponseError,
    );
  });

  it("requires an API key", async () => {
    const provider = createProvider(
      captureFetch(completionResponse("{}")).fetch,
      { apiKey: "" },
    );

    await assert.rejects(
      () => provider.generatePatch(patchContext),
      OpenAiConfigurationError,
    );
  });
});
