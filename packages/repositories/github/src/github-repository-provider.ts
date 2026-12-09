import type {
  CommitInfo,
  CreatePullRequestInput,
  PullRequest,
  RepositoryFile,
  RepositoryProvider,
  RepositoryRef,
} from "@healops/core";

export type GitHubFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface GitHubRepositoryProviderOptions {
  /** Read-only GitHub token. Public repositories may omit it. */
  token?: string;
  /** `owner/name` allowlist. Empty means deny all. */
  allowedRepositories: string[];
  /** GitHub API base URL. */
  apiUrl?: string;
  timeoutMs?: number;
  maxFileBytes?: number;
  /** Injectable fetch implementation for tests. */
  fetch?: GitHubFetch;
}

const OWNER_OR_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;
const DEFAULT_API_URL = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024;

export class GitHubRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubRepositoryError";
  }
}

export class RepositoryNotAllowedError extends GitHubRepositoryError {
  constructor(repositoryId: string) {
    super(`Repository is not allowlisted: ${repositoryId}`);
    this.name = "RepositoryNotAllowedError";
  }
}

export class InvalidRepositoryError extends GitHubRepositoryError {
  constructor() {
    super("Invalid repository reference; expected owner/name");
    this.name = "InvalidRepositoryError";
  }
}

export class UnsafeRepositoryPathError extends GitHubRepositoryError {
  constructor(path: string) {
    super(`Unsafe repository path: ${path}`);
    this.name = "UnsafeRepositoryPathError";
  }
}

export class FileTooLargeError extends GitHubRepositoryError {
  constructor(path: string, size: number, maxBytes: number) {
    super(
      `Repository file exceeds the ${maxBytes}-byte limit: ${path} (${size} bytes)`,
    );
    this.name = "FileTooLargeError";
  }
}

export class GitHubApiError extends GitHubRepositoryError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GitHubApiError";
  }
}

export class GitHubRateLimitError extends GitHubApiError {
  constructor(
    status: number,
    readonly retryAfter?: string,
  ) {
    super("GitHub API rate limit exceeded", status);
    this.name = "GitHubRateLimitError";
  }
}

export class GitHubTimeoutError extends GitHubRepositoryError {
  constructor(timeoutMs: number) {
    super(`GitHub API request timed out after ${timeoutMs}ms`);
    this.name = "GitHubTimeoutError";
  }
}

export class NotImplementedError extends GitHubRepositoryError {
  constructor(operation: string) {
    super(`${operation} is not implemented yet`);
    this.name = "NotImplementedError";
  }
}

interface GitHubContentResponse {
  type?: string;
  encoding?: string;
  size?: number;
  content?: string;
}

interface GitHubCommitResponse {
  sha?: string;
  html_url?: string;
  commit?: {
    message?: string;
    author?: {
      name?: string;
      date?: string;
    };
  };
}

/**
 * Read-only GitHub repository adapter.
 *
 * Pull-request creation is intentionally deferred to a later milestone.
 */
export class GitHubRepositoryProvider implements RepositoryProvider {
  private readonly token?: string;
  private readonly allowedRepositories: Set<string>;
  private readonly apiUrl: string;
  private readonly timeoutMs: number;
  private readonly maxFileBytes: number;
  private readonly fetchImpl: GitHubFetch;

  constructor(options: GitHubRepositoryProviderOptions) {
    this.token = options.token?.trim() || undefined;
    this.allowedRepositories = new Set(
      options.allowedRepositories.map((repository) =>
        repository.trim().toLowerCase(),
      ),
    );
    this.apiUrl = (options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  getName(): string {
    return "github";
  }

  async getFile(
    repository: RepositoryRef,
    path: string,
  ): Promise<RepositoryFile | null> {
    this.assertAllowed(repository);
    const safePath = encodeRepositoryPath(path);
    const url = this.buildUrl(repository, `contents/${safePath}`, {
      ...(repository.ref ? { ref: repository.ref } : {}),
    });
    const response = await this.request(url);

    if (response.status === 404) {
      return null;
    }
    this.assertSuccessful(response);

    const payload = (await response.json()) as GitHubContentResponse;
    if (payload.type !== "file" || typeof payload.size !== "number") {
      return null;
    }
    if (payload.size > this.maxFileBytes) {
      throw new FileTooLargeError(path, payload.size, this.maxFileBytes);
    }

    if (payload.encoding !== "base64" || typeof payload.content !== "string") {
      return null;
    }

    return {
      path,
      content: Buffer.from(payload.content, "base64").toString("utf8"),
    };
  }

  async getRecentCommits(
    repository: RepositoryRef,
    limit = 10,
  ): Promise<CommitInfo[]> {
    this.assertAllowed(repository);
    const requestedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 10;
    const pageSize = Math.min(Math.max(requestedLimit, 1), 100);
    const url = this.buildUrl(repository, "commits", {
      per_page: String(pageSize),
      ...(repository.ref ? { sha: repository.ref } : {}),
    });
    const response = await this.request(url);
    this.assertSuccessful(response);

    const payload = (await response.json()) as GitHubCommitResponse[];
    if (!Array.isArray(payload)) {
      throw new GitHubApiError("Unexpected GitHub commits response", 200);
    }

    return payload.map((commit) => ({
      sha: commit.sha ?? "",
      message: commit.commit?.message ?? "",
      author: commit.commit?.author?.name,
      date: commit.commit?.author?.date,
      url: commit.html_url,
    }));
  }

  async createPullRequest(
    _input: CreatePullRequestInput,
  ): Promise<PullRequest> {
    throw new NotImplementedError("GitHub pull request creation");
  }

  private assertAllowed(repository: RepositoryRef): void {
    if (
      !OWNER_OR_NAME_PATTERN.test(repository.owner) ||
      !OWNER_OR_NAME_PATTERN.test(repository.name)
    ) {
      throw new InvalidRepositoryError();
    }

    const repositoryId = `${repository.owner}/${repository.name}`.toLowerCase();
    if (!this.allowedRepositories.has(repositoryId)) {
      throw new RepositoryNotAllowedError(repositoryId);
    }
  }

  private buildUrl(
    repository: RepositoryRef,
    resource: string,
    query: Record<string, string> = {},
  ): string {
    const params = new URLSearchParams(query);
    const suffix = params.toString();
    return `${this.apiUrl}/repos/${repository.owner}/${repository.name}/${resource}${
      suffix ? `?${suffix}` : ""
    }`;
  }

  private async request(url: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "healops",
      };
      if (this.token) {
        headers.authorization = `Bearer ${this.token}`;
      }

      return await this.fetchImpl(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new GitHubTimeoutError(this.timeoutMs);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private assertSuccessful(response: Response): void {
    if (response.ok) {
      return;
    }

    const rateLimitRemaining = response.headers.get("x-ratelimit-remaining");
    if (
      response.status === 429 ||
      (response.status === 403 && rateLimitRemaining === "0")
    ) {
      throw new GitHubRateLimitError(
        response.status,
        response.headers.get("retry-after") ?? undefined,
      );
    }

    throw new GitHubApiError(
      `GitHub API request failed with status ${response.status}`,
      response.status,
    );
  }
}

function encodeRepositoryPath(path: string): string {
  const normalized = path.trim().replace(/\\/g, "/");
  if (
    normalized.length === 0 ||
    normalized.startsWith("/") ||
    normalized.includes("\0") ||
    /^[A-Za-z]:\//.test(normalized)
  ) {
    throw new UnsafeRepositoryPathError(path);
  }

  const segments = normalized.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new UnsafeRepositoryPathError(path);
  }

  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}
