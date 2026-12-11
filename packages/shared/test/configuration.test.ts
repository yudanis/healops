import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ConfigurationError, loadConfig } from "../src";

const VALID_DATABASE_URL = "postgresql://healops:healops@localhost:5432/healops";
const VALID_REDIS_URL = "redis://localhost:6379";
const VALID_SECRET = "a".repeat(32);
const VALID_PRODUCTION_ENV = {
  NODE_ENV: "production",
  DATABASE_URL: VALID_DATABASE_URL,
  REDIS_URL: VALID_REDIS_URL,
  SENTRY_WEBHOOK_SECRET: VALID_SECRET,
};

function expectConfigurationError(
  callback: () => unknown,
  matcher: (error: ConfigurationError) => void,
): void {
  assert.throws(callback, (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    matcher(error);
    return true;
  });
}

describe("loadConfig", () => {
  it("provides safe development defaults without loading a .env file", () => {
    const config = loadConfig({});

    assert.equal(config.nodeEnv, "development");
    assert.equal(config.isProduction, false);
    assert.equal(config.api.port, 4000);
    assert.equal(config.database.url, VALID_DATABASE_URL + "?schema=public");
    assert.equal(config.redis.url, VALID_REDIS_URL);
    assert.deepEqual(config.sentry.projectRepositories, {});
    assert.equal(config.github.baseBranch, "main");
    assert.deepEqual(config.github.allowedRepositories, []);
    assert.equal(config.github.apiUrl, "https://api.github.com");
    assert.equal(config.github.timeoutMs, 10_000);
    assert.equal(config.openai.model, "gpt-4o-mini");
    assert.equal(config.openai.baseUrl, "https://api.openai.com/v1");
    assert.equal(config.openai.timeoutMs, 30_000);
    assert.equal(config.delivery.provider, "unavailable");
    assert.equal(config.delivery.n8n.webhookUrl, undefined);
    assert.equal(config.delivery.n8n.timeoutMs, 10_000);
    assert.equal(config.execution.timeoutMs, 300_000);
  });

  it("parses documented environment values", () => {
    const config = loadConfig({
      PORT: "4100",
      DATABASE_URL: VALID_DATABASE_URL,
      REDIS_URL: "rediss://redis.example.test:6380",
      SENTRY_PROJECT_REPOSITORIES:
        "cubetimer-server=owner/cubetimer,cubetimer-web=owner/cubetimer",
      SENTRY_DEFAULT_REPOSITORY: "owner/cubetimer",
      GITHUB_ALLOWED_REPOSITORIES: "owner/cubetimer",
      GITHUB_BASE_BRANCH: "release/1.x",
      GITHUB_API_URL: "https://github.example.test/api/v3",
      GITHUB_TIMEOUT_MS: "2500",
      DELIVERY_PROVIDER: "n8n",
      N8N_WEBHOOK_URL: "https://n8n.example.test/webhook/healops-pr",
      N8N_WEBHOOK_SECRET: "n8n-test-secret",
      N8N_TIMEOUT_MS: "2500",
      EXECUTION_TIMEOUT_MS: "1500",
      OPENAI_MODEL: "gpt-test",
      OPENAI_BASE_URL: "https://openai.example.test/v1",
      OPENAI_TIMEOUT_MS: "4500",
    });

    assert.equal(config.api.port, 4100);
    assert.deepEqual(config.sentry.projectRepositories, {
      "cubetimer-server": "owner/cubetimer",
      "cubetimer-web": "owner/cubetimer",
    });
    assert.equal(config.sentry.defaultRepositoryId, "owner/cubetimer");
    assert.deepEqual(config.github.allowedRepositories, ["owner/cubetimer"]);
    assert.equal(config.github.baseBranch, "release/1.x");
    assert.equal(config.github.apiUrl, "https://github.example.test/api/v3");
    assert.equal(config.github.timeoutMs, 2500);
    assert.equal(config.delivery.provider, "n8n");
    assert.equal(
      config.delivery.n8n.webhookUrl,
      "https://n8n.example.test/webhook/healops-pr",
    );
    assert.equal(config.delivery.n8n.secret, "n8n-test-secret");
    assert.equal(config.delivery.n8n.timeoutMs, 2500);
    assert.equal(config.execution.timeoutMs, 1500);
    assert.equal(config.openai.model, "gpt-test");
    assert.equal(config.openai.baseUrl, "https://openai.example.test/v1");
    assert.equal(config.openai.timeoutMs, 4500);
  });

  it("rejects unsupported delivery providers", () => {
    expectConfigurationError(
      () => loadConfig({ DELIVERY_PROVIDER: "github" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.startsWith("DELIVERY_PROVIDER"),
          ),
        );
      },
    );
  });

  it("requires n8n webhook settings when n8n delivery is selected", () => {
    expectConfigurationError(
      () => loadConfig({ DELIVERY_PROVIDER: "n8n" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) => issue.startsWith("N8N_WEBHOOK_URL")),
        );
        assert.ok(
          error.issues.some((issue) => issue.startsWith("N8N_WEBHOOK_SECRET")),
        );
      },
    );
  });

  it("rejects an invalid port", () => {
    expectConfigurationError(
      () => loadConfig({ PORT: "not-a-number" }),
      (error) => {
        assert.ok(error.issues.some((issue) => issue.startsWith("PORT")));
      },
    );

    expectConfigurationError(
      () => loadConfig({ PORT: "70000" }),
      (error) => {
        assert.ok(error.issues.some((issue) => issue.startsWith("PORT")));
      },
    );
  });

  it("rejects invalid database and Redis URLs", () => {
    expectConfigurationError(
      () => loadConfig({ DATABASE_URL: "mysql://localhost/healops" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) => issue.startsWith("DATABASE_URL")),
        );
      },
    );

    expectConfigurationError(
      () => loadConfig({ REDIS_URL: "http://localhost:6379" }),
      (error) => {
        assert.ok(error.issues.some((issue) => issue.startsWith("REDIS_URL")));
      },
    );
  });

  it("rejects malformed repository configuration", () => {
    expectConfigurationError(
      () =>
        loadConfig({
          SENTRY_PROJECT_REPOSITORIES: "cubetimer-server",
        }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.includes("SENTRY_PROJECT_REPOSITORIES"),
          ),
        );
      },
    );

    expectConfigurationError(
      () =>
        loadConfig({
          SENTRY_PROJECT_REPOSITORIES: "cubetimer-server=not-a-repository",
        }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.includes("SENTRY_PROJECT_REPOSITORIES"),
          ),
        );
      },
    );

    expectConfigurationError(
      () => loadConfig({ GITHUB_ALLOWED_REPOSITORIES: "invalid" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.includes("GITHUB_ALLOWED_REPOSITORIES"),
          ),
        );
      },
    );
  });

  it("requires explicit infrastructure and webhook secrets in production", () => {
    expectConfigurationError(
      () => loadConfig({ NODE_ENV: "production" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) => issue.startsWith("DATABASE_URL")),
        );
        assert.ok(error.issues.some((issue) => issue.startsWith("REDIS_URL")));
        assert.ok(
          error.issues.some((issue) => issue.includes("SENTRY_WEBHOOK_SECRET")),
        );
      },
    );
  });

  it("rejects placeholder webhook secrets in production", () => {
    expectConfigurationError(
      () =>
        loadConfig({
          ...VALID_PRODUCTION_ENV,
          SENTRY_WEBHOOK_SECRET: "change-me",
        }),
      (error) => {
        assert.ok(
          error.issues.some((issue) => issue.includes("SENTRY_WEBHOOK_SECRET")),
        );
      },
    );
  });

  it("normalizes placeholder secrets to undefined in development", () => {
    const config = loadConfig({
      SENTRY_WEBHOOK_SECRET: "change-me",
      SENTRY_CLIENT_SECRET: "change-me",
    });

    assert.equal(config.sentry.webhookSecret, undefined);
    assert.equal(config.sentry.clientSecret, undefined);
  });

  it("requires an allowlist when a GitHub token is configured", () => {
    expectConfigurationError(
      () => loadConfig({ GITHUB_TOKEN: "token-value" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.includes("GITHUB_ALLOWED_REPOSITORIES"),
          ),
        );
      },
    );
  });

  it("accepts valid production configuration", () => {
    const config = loadConfig(VALID_PRODUCTION_ENV);

    assert.equal(config.isProduction, true);
    assert.equal(config.sentry.webhookSecret, VALID_SECRET);
    assert.equal(config.database.url, VALID_DATABASE_URL);
    assert.equal(config.redis.url, VALID_REDIS_URL);
  });

  it("never includes secret values in validation errors", () => {
    const secret = "super-secret-value";

    expectConfigurationError(
      () =>
        loadConfig({
          ...VALID_PRODUCTION_ENV,
          DATABASE_URL: "not-a-url",
          SENTRY_WEBHOOK_SECRET: secret,
        }),
      (error) => {
        assert.equal(error.message.includes(secret), false);
      },
    );
  });

  it("rejects an invalid base branch", () => {
    expectConfigurationError(
      () => loadConfig({ GITHUB_BASE_BRANCH: "-invalid" }),
      (error) => {
        assert.ok(
          error.issues.some((issue) =>
            issue.includes("GITHUB_BASE_BRANCH"),
          ),
        );
      },
    );
  });
});
