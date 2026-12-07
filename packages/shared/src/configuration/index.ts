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
}

export interface OpenAiConfig {
  apiKey?: string;
  model: string;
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
  execution: ExecutionConfig;
}

type Env = Record<string, string | undefined>;

function parseIntOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePairs(value: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of splitList(value)) {
    const separator = entry.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = entry.slice(0, separator).trim();
    const val = entry.slice(separator + 1).trim();
    if (key && val) {
      result[key] = val;
    }
  }
  return result;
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

export function loadConfig(env: Env = process.env): AppConfig {
  loadDotEnvFiles();
  const nodeEnv = env.NODE_ENV ?? "development";

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    api: {
      port: parseIntOr(env.PORT, 4000),
    },
    database: {
      url:
        env.DATABASE_URL ??
        "postgresql://healops:healops@localhost:5432/healops?schema=public",
    },
    redis: {
      url: env.REDIS_URL ?? "redis://localhost:6379",
    },
    sentry: {
      webhookSecret: env.SENTRY_WEBHOOK_SECRET,
      clientSecret: env.SENTRY_CLIENT_SECRET,
      projectRepositories: parsePairs(env.SENTRY_PROJECT_REPOSITORIES),
      defaultRepositoryId: env.SENTRY_DEFAULT_REPOSITORY,
    },
    github: {
      token: env.GITHUB_TOKEN,
      allowedRepositories: splitList(env.GITHUB_ALLOWED_REPOSITORIES),
      baseBranch: env.GITHUB_BASE_BRANCH ?? "main",
    },
    openai: {
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL ?? "gpt-4o-mini",
    },
    execution: {
      timeoutMs: parseIntOr(env.EXECUTION_TIMEOUT_MS, 300_000),
    },
  };
}
