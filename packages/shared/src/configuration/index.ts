import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { config as loadDotenv } from "dotenv";

export interface ApiConfig {
  port: number;
}

export interface DatabaseConfig {
  url: string;
}

export interface RedisConfig {
  url: string;
}

export interface SentryConfig {
  webhookSecret?: string;
  clientSecret?: string;
  projectRepositories: Record<string, string>;
  defaultRepositoryId?: string;
}

export interface GithubConfig {
  token?: string;
  allowedRepositories: string[];
  baseBranch: string;
  apiUrl: string;
  timeoutMs: number;
}

export interface OpenAiConfig {
  apiKey?: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
}

export type DeliveryProviderName = "unavailable" | "n8n";

export interface N8nConfig {
  webhookUrl?: string;
  secret?: string;
  timeoutMs: number;
}

export interface DeliveryConfig {
  provider: DeliveryProviderName;
  n8n: N8nConfig;
}

export interface ExecutionConfig {
  timeoutMs: number;
}

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  api: ApiConfig;
  database: DatabaseConfig;
  redis: RedisConfig;
  sentry: SentryConfig;
  github: GithubConfig;
  openai: OpenAiConfig;
  delivery: DeliveryConfig;
  execution: ExecutionConfig;
}

type Env = Record<string, string | undefined>;

const DEFAULT_DATABASE_URL =
  "postgresql://healops:healops@localhost:5432/healops?schema=public";
const DEFAULT_REDIS_URL = "redis://localhost:6379";
const DEFAULT_BASE_BRANCH = "main";
const DEFAULT_GITHUB_API_URL = "https://api.github.com";
const DEFAULT_GITHUB_TIMEOUT_MS = 10_000;
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_OPENAI_TIMEOUT_MS = 30_000;
const DEFAULT_N8N_TIMEOUT_MS = 10_000;
const DEFAULT_DELIVERY_PROVIDER = "unavailable";
const DELIVERY_PROVIDERS = new Set(["unavailable", "n8n"]);
const DEFAULT_EXECUTION_TIMEOUT_MS = 300_000;
const MAX_EXECUTION_TIMEOUT_MS = 86_400_000;
const VALID_NODE_ENVS = new Set([
  "development",
  "test",
  "staging",
  "production",
]);
const PLACEHOLDER_SECRETS = new Set(["", "change-me", "changeme", "test"]);
const REPOSITORY_ID_PATTERN =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;

export class ConfigurationError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n- ${issues.join("\n- ")}`);
    this.name = "ConfigurationError";
  }
}

function parseIntInRange(
  name: string,
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  issues: string[],
): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }

  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return fallback;
  }

  return parsed;
}

function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function validateUrl(
  name: string,
  value: string,
  protocols: string[],
  issues: string[],
): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    issues.push(
      `${name} must be a valid URL using ${protocols.join(" or ")}`,
    );
    return;
  }

  if (!protocols.includes(parsed.protocol)) {
    issues.push(
      `${name} must use ${protocols.join(" or ")}`,
    );
  }
}

function parseRepositoryList(
  name: string,
  value: string | undefined,
  issues: string[],
): string[] {
  const repositories = splitList(value);
  if (repositories.some((entry) => !REPOSITORY_ID_PATTERN.test(entry))) {
    issues.push(`${name} must contain only comma-separated <owner/name> values`);
  }
  return repositories.filter((entry) => REPOSITORY_ID_PATTERN.test(entry));
}

function parsePairs(
  value: string | undefined,
  issues: string[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of splitList(value)) {
    const separator = entry.indexOf("=");
    if (separator <= 0) {
      issues.push(
        "SENTRY_PROJECT_REPOSITORIES entries must use <project-slug>=<owner/name>",
      );
      continue;
    }

    const key = entry.slice(0, separator).trim();
    const val = entry.slice(separator + 1).trim();
    if (!key || !val || !REPOSITORY_ID_PATTERN.test(val)) {
      issues.push(
        `SENTRY_PROJECT_REPOSITORIES entry for "${key || "unknown"}" must map to <owner/name>`,
      );
      continue;
    }

    result[key] = val;
  }
  return result;
}

function isPlaceholderSecret(value: string | undefined): boolean {
  if (value === undefined) {
    return true;
  }
  return PLACEHOLDER_SECRETS.has(value.trim().toLowerCase());
}

function sanitizeSecret(value: string | undefined): string | undefined {
  return isPlaceholderSecret(value) ? undefined : value?.trim();
}

function isValidBranch(value: string): boolean {
  return (
    BRANCH_PATTERN.test(value) &&
    !value.startsWith("-") &&
    !value.includes("..")
  );
}

let dotenvLoaded = false;

function loadDotEnvFiles(): void {
  if (dotenvLoaded) {
    return;
  }
  dotenvLoaded = true;

  const candidates = [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "../../.env"),
  ];

  for (const path of candidates) {
    if (existsSync(path)) {
      loadDotenv({ path });
      return;
    }
  }
}

/**
 * Load and validate application configuration.
 *
 * Passing an explicit environment object disables `.env` loading, which keeps
 * unit tests deterministic. Omitting it loads `.env` from the workspace or the
 * repository root and then validates `process.env`.
 */
export function loadConfig(env?: Env): AppConfig {
  let source: Env;
  if (env === undefined) {
    loadDotEnvFiles();
    source = process.env;
  } else {
    source = env;
  }

  const issues: string[] = [];
  const nodeEnv = source.NODE_ENV?.trim() || "development";
  if (!VALID_NODE_ENVS.has(nodeEnv)) {
    issues.push(
      `NODE_ENV must be one of ${Array.from(VALID_NODE_ENVS).join(", ")}`,
    );
  }
  const isProduction = nodeEnv === "production";

  const port = parseIntInRange("PORT", source.PORT, 4000, 1, 65535, issues);
  const executionTimeoutMs = parseIntInRange(
    "EXECUTION_TIMEOUT_MS",
    source.EXECUTION_TIMEOUT_MS,
    DEFAULT_EXECUTION_TIMEOUT_MS,
    1_000,
    MAX_EXECUTION_TIMEOUT_MS,
    issues,
  );

  const databaseUrl = source.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  if (isProduction && !source.DATABASE_URL?.trim()) {
    issues.push("DATABASE_URL is required in production");
  }
  validateUrl(
    "DATABASE_URL",
    databaseUrl,
    ["postgres:", "postgresql:"],
    issues,
  );

  const redisUrl = source.REDIS_URL?.trim() || DEFAULT_REDIS_URL;
  if (isProduction && !source.REDIS_URL?.trim()) {
    issues.push("REDIS_URL is required in production");
  }
  validateUrl("REDIS_URL", redisUrl, ["redis:", "rediss:"], issues);

  const projectRepositories = parsePairs(
    source.SENTRY_PROJECT_REPOSITORIES,
    issues,
  );
  const defaultRepositoryId =
    source.SENTRY_DEFAULT_REPOSITORY?.trim() || undefined;
  if (
    defaultRepositoryId &&
    !REPOSITORY_ID_PATTERN.test(defaultRepositoryId)
  ) {
    issues.push("SENTRY_DEFAULT_REPOSITORY must use <owner/name>");
  }

  const webhookSecret = sanitizeSecret(source.SENTRY_WEBHOOK_SECRET);
  const clientSecret = sanitizeSecret(source.SENTRY_CLIENT_SECRET);
  if (
    isProduction &&
    webhookSecret === undefined &&
    clientSecret === undefined
  ) {
    issues.push(
      "SENTRY_WEBHOOK_SECRET (or SENTRY_CLIENT_SECRET) is required in production",
    );
  }

  const allowedRepositories = parseRepositoryList(
    "GITHUB_ALLOWED_REPOSITORIES",
    source.GITHUB_ALLOWED_REPOSITORIES,
    issues,
  );
  const baseBranch =
    source.GITHUB_BASE_BRANCH?.trim() || DEFAULT_BASE_BRANCH;
  if (!isValidBranch(baseBranch)) {
    issues.push("GITHUB_BASE_BRANCH must be a valid branch name");
  }

  const githubToken = source.GITHUB_TOKEN?.trim() || undefined;
  if (githubToken && allowedRepositories.length === 0) {
    issues.push(
      "GITHUB_ALLOWED_REPOSITORIES must not be empty when GITHUB_TOKEN is set",
    );
  }
  const githubApiUrl =
    source.GITHUB_API_URL?.trim() || DEFAULT_GITHUB_API_URL;
  validateUrl("GITHUB_API_URL", githubApiUrl, ["https:"], issues);
  const githubTimeoutMs = parseIntInRange(
    "GITHUB_TIMEOUT_MS",
    source.GITHUB_TIMEOUT_MS,
    DEFAULT_GITHUB_TIMEOUT_MS,
    1_000,
    120_000,
    issues,
  );

  const openaiModel =
    source.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const openaiApiKey = source.OPENAI_API_KEY?.trim() || undefined;
  const openaiBaseUrl =
    source.OPENAI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL;
  validateUrl("OPENAI_BASE_URL", openaiBaseUrl, ["https:"], issues);
  const openaiTimeoutMs = parseIntInRange(
    "OPENAI_TIMEOUT_MS",
    source.OPENAI_TIMEOUT_MS,
    DEFAULT_OPENAI_TIMEOUT_MS,
    1_000,
    120_000,
    issues,
  );

  const deliveryProviderValue =
    source.DELIVERY_PROVIDER?.trim().toLowerCase() ||
    DEFAULT_DELIVERY_PROVIDER;
  let deliveryProvider: DeliveryProviderName = "unavailable";
  if (DELIVERY_PROVIDERS.has(deliveryProviderValue)) {
    deliveryProvider = deliveryProviderValue as DeliveryProviderName;
  } else {
    issues.push(
      "DELIVERY_PROVIDER must be one of unavailable, n8n",
    );
  }

  const n8nWebhookUrl = source.N8N_WEBHOOK_URL?.trim() || undefined;
  if (n8nWebhookUrl) {
    validateUrl("N8N_WEBHOOK_URL", n8nWebhookUrl, ["http:", "https:"], issues);
    if (isProduction && deliveryProvider === "n8n") {
      try {
        if (new URL(n8nWebhookUrl).protocol !== "https:") {
          issues.push("N8N_WEBHOOK_URL must use https in production");
        }
      } catch {
        // validateUrl already reported the malformed URL.
      }
    }
  }
  const n8nSecret = sanitizeSecret(source.N8N_WEBHOOK_SECRET);
  if (deliveryProvider === "n8n") {
    if (!n8nWebhookUrl) {
      issues.push(
        "N8N_WEBHOOK_URL is required when DELIVERY_PROVIDER is n8n",
      );
    }
    if (!n8nSecret) {
      issues.push(
        "N8N_WEBHOOK_SECRET is required when DELIVERY_PROVIDER is n8n",
      );
    }
  }
  const n8nTimeoutMs = parseIntInRange(
    "N8N_TIMEOUT_MS",
    source.N8N_TIMEOUT_MS,
    DEFAULT_N8N_TIMEOUT_MS,
    1_000,
    120_000,
    issues,
  );

  if (issues.length > 0) {
    throw new ConfigurationError(issues);
  }

  return {
    nodeEnv,
    isProduction,
    api: {
      port,
    },
    database: {
      url: databaseUrl,
    },
    redis: {
      url: redisUrl,
    },
    sentry: {
      webhookSecret,
      clientSecret,
      projectRepositories,
      defaultRepositoryId,
    },
    github: {
      token: githubToken,
      allowedRepositories,
      baseBranch,
      apiUrl: githubApiUrl,
      timeoutMs: githubTimeoutMs,
    },
    openai: {
      apiKey: openaiApiKey,
      model: openaiModel,
      baseUrl: openaiBaseUrl,
      timeoutMs: openaiTimeoutMs,
    },
    delivery: {
      provider: deliveryProvider,
      n8n: {
        webhookUrl: n8nWebhookUrl,
        secret: n8nSecret,
        timeoutMs: n8nTimeoutMs,
      },
    },
    execution: {
      timeoutMs: executionTimeoutMs,
    },
  };
}
