import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RepositoryRef } from "@healops/core";

import {
  GitHubApiError,
  GitHubRateLimitError,
  GitHubRepositoryProvider,
  InvalidRepositoryError,
  RepositoryNotAllowedError,
  UnsafeRepositoryPathError,
  type GitHubFetch,
} from "../src";

const repository: RepositoryRef = {
  owner: "acme",
  name: "cubetimer",
  ref: "main",
};

const allowedRepositories = ["acme/cubetimer"];

interface CapturedRequest {
  url: string;
  init?: RequestInit;
}

function captureFetch(
  response: Response,
): { fetch: GitHubFetch; calls: CapturedRequest[] } {
  const calls: CapturedRequest[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return response;
    },
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function createProvider(fetch: GitHubFetch, overrides = {}) {
  return new GitHubRepositoryProvider({
    token: "test-token",
    allowedRepositories,
    apiUrl: "https://api.github.test",
    fetch,
    ...overrides,
  });
}

describe("GitHubRepositoryProvider", () => {
  it("decodes a file from an allowlisted repository", async () => {
    const { fetch, calls } = captureFetch(
      jsonResponse({
        type: "file",
        encoding: "base64",
        size: 12,
        content: Buffer.from("hello world\n").toString("base64"),
      }),
    );
    const provider = createProvider(fetch);

    const file = await provider.getFile(repository, "apps/api/src/index.ts");

    assert.deepEqual(file, {
      path: "apps/api/src/index.ts",
      content: "hello world\n",
    });
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(
      url.pathname,
      "/repos/acme/cubetimer/contents/apps/api/src/index.ts",
    );
    assert.equal(url.searchParams.get("ref"), "main");
    assert.equal(
      (calls[0].init?.headers as Record<string, string>).authorization,
      "Bearer test-token",
    );
  });

  it("returns null for a missing file", async () => {
    const { fetch } = captureFetch(jsonResponse({ message: "Not Found" }, 404));
    const provider = createProvider(fetch);

    assert.equal(await provider.getFile(repository, "missing.ts"), null);
  });

  it("rejects repositories outside the allowlist without calling GitHub", async () => {
    const { fetch, calls } = captureFetch(jsonResponse({}));
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.getFile({ owner: "evil", name: "repo" }, "src/index.ts"),
      RepositoryNotAllowedError,
    );
    assert.equal(calls.length, 0);
  });

  it("denies every repository when the allowlist is empty", async () => {
    const { fetch, calls } = captureFetch(jsonResponse({}));
    const provider = createProvider(fetch, { allowedRepositories: [] });

    await assert.rejects(
      () => provider.getFile(repository, "src/index.ts"),
      RepositoryNotAllowedError,
    );
    assert.equal(calls.length, 0);
  });

  it("rejects malformed repository references", async () => {
    const { fetch, calls } = captureFetch(jsonResponse({}));
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.getFile({ owner: "acme/evil", name: "repo" }, "a.ts"),
      InvalidRepositoryError,
    );
    assert.equal(calls.length, 0);
  });

  it("rejects path traversal and absolute paths", async () => {
    const { fetch, calls } = captureFetch(jsonResponse({}));
    const provider = createProvider(fetch);

    for (const path of [
      "../etc/passwd",
      "src/../../secret",
      "/etc/passwd",
      "src//index.ts",
      "src/./index.ts",
      "C:\\Windows\\win.ini",
    ]) {
      await assert.rejects(
        () => provider.getFile(repository, path),
        UnsafeRepositoryPathError,
        path,
      );
    }
    assert.equal(calls.length, 0);
  });

  it("rejects files above the configured size limit", async () => {
    const { fetch } = captureFetch(
      jsonResponse({
        type: "file",
        encoding: "base64",
        size: 1_000,
        content: "",
      }),
    );
    const provider = createProvider(fetch, { maxFileBytes: 100 });

    await assert.rejects(
      () => provider.getFile(repository, "big.ts"),
      /exceeds the 100-byte limit/,
    );
  });

  it("maps recent commits and uses the sha ref", async () => {
    const { fetch, calls } = captureFetch(
      jsonResponse([
        {
          sha: "abc123",
          html_url: "https://github.com/acme/cubetimer/commit/abc123",
          commit: {
            message: "Fix timer race",
            author: { name: "Yudanis", date: "2026-01-01T00:00:00Z" },
          },
        },
      ]),
    );
    const provider = createProvider(fetch);

    const commits = await provider.getRecentCommits(repository, 2);

    assert.deepEqual(commits, [
      {
        sha: "abc123",
        message: "Fix timer race",
        author: "Yudanis",
        date: "2026-01-01T00:00:00Z",
        url: "https://github.com/acme/cubetimer/commit/abc123",
      },
    ]);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/repos/acme/cubetimer/commits");
    assert.equal(url.searchParams.get("per_page"), "2");
    assert.equal(url.searchParams.get("sha"), "main");
  });

  it("reports GitHub rate limits with retry metadata", async () => {
    const { fetch } = captureFetch(
      jsonResponse(
        { message: "API rate limit exceeded" },
        403,
        { "retry-after": "60", "x-ratelimit-remaining": "0" },
      ),
    );
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.getFile(repository, "src/index.ts"),
      (error) =>
        error instanceof GitHubRateLimitError &&
        error.status === 403 &&
        error.retryAfter === "60",
    );
  });

  it("wraps other GitHub API failures", async () => {
    const { fetch } = captureFetch(jsonResponse({ message: "Server error" }, 500));
    const provider = createProvider(fetch);

    await assert.rejects(
      () => provider.getRecentCommits(repository),
      (error) => error instanceof GitHubApiError && error.status === 500,
    );
  });

  it("does not implement pull request creation yet", async () => {
    const { fetch } = captureFetch(jsonResponse({}));
    const provider = createProvider(fetch);

    await assert.rejects(
      () =>
        provider.createPullRequest({
          repository,
          baseBranch: "main",
          headBranch: "healops/fix",
          title: "Fix",
          body: "Body",
          changes: [],
          commitMessage: "Fix",
        }),
      /not implemented/,
    );
  });
});
