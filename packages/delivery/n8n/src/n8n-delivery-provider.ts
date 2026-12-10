import { createHmac } from "node:crypto";

import type {
  DeliveryProvider,
  DeliveryRequest,
  PullRequest,
} from "@healops/core";

export type N8nFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface N8nDeliveryProviderOptions {
  webhookUrl: string;
  secret: string;
  timeoutMs?: number;
  /** Injectable fetch implementation for tests. */
  fetch?: N8nFetch;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DELIVERY_EVENT = "pull_request.requested";

export class N8nDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "N8nDeliveryError";
  }
}

export class N8nConfigurationError extends N8nDeliveryError {
  constructor(message: string) {
    super(message);
    this.name = "N8nConfigurationError";
  }
}

export class N8nResponseError extends N8nDeliveryError {
  constructor(readonly status: number) {
    super(`n8n delivery webhook failed with status ${status}`);
    this.name = "N8nResponseError";
  }
}

export class N8nInvalidResponseError extends N8nDeliveryError {
  constructor(message: string) {
    super(message);
    this.name = "N8nInvalidResponseError";
  }
}

export class N8nTimeoutError extends N8nDeliveryError {
  constructor(timeoutMs: number) {
    super(`n8n delivery webhook timed out after ${timeoutMs}ms`);
    this.name = "N8nTimeoutError";
  }
}

/**
 * Delivers a pull-request request to an n8n workflow over a signed webhook.
 *
 * n8n owns repository write credentials and app-specific PR automation. HealOps
 * only sends a versioned, HMAC-signed request and stores the returned PR URL.
 */
export class N8nDeliveryProvider implements DeliveryProvider {
  private readonly webhookUrl: string;
  private readonly secret: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: N8nFetch;

  constructor(options: N8nDeliveryProviderOptions) {
    this.webhookUrl = options.webhookUrl.trim();
    this.secret = options.secret.trim();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? globalThis.fetch;

    if (!this.webhookUrl) {
      throw new N8nConfigurationError("N8N_WEBHOOK_URL is required");
    }
    let parsed: URL;
    try {
      parsed = new URL(this.webhookUrl);
    } catch {
      throw new N8nConfigurationError("N8N_WEBHOOK_URL must be a valid URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new N8nConfigurationError(
        "N8N_WEBHOOK_URL must use http or https",
      );
    }
    if (!this.secret) {
      throw new N8nConfigurationError("N8N_WEBHOOK_SECRET is required");
    }
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new N8nConfigurationError("N8N_TIMEOUT_MS must be a positive integer");
    }
  }

  getName(): string {
    return "n8n";
  }

  async createPullRequest(input: DeliveryRequest): Promise<PullRequest> {
    const body = JSON.stringify(this.buildPayload(input));
    const signature = createHmac("sha256", this.secret)
      .update(body)
      .digest("hex");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "healops",
          "x-healops-event": DELIVERY_EVENT,
          "x-healops-delivery-id": input.idempotencyKey,
          "x-healops-signature": signature,
        },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new N8nResponseError(response.status);
      }

      return await this.parseResponse(response);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new N8nTimeoutError(this.timeoutMs);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private buildPayload(input: DeliveryRequest): Record<string, unknown> {
    return {
      version: 1,
      event: DELIVERY_EVENT,
      investigationId: input.investigationId,
      idempotencyKey: input.idempotencyKey,
      repository: input.repository,
      baseBranch: input.baseBranch,
      headBranch: input.headBranch,
      title: input.title,
      body: input.body,
      changes: input.changes,
      commitMessage: input.commitMessage,
    };
  }

  private async parseResponse(response: Response): Promise<PullRequest> {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new N8nInvalidResponseError(
        "n8n delivery webhook returned invalid JSON",
      );
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new N8nInvalidResponseError(
        "n8n delivery webhook returned an invalid result",
      );
    }

    const record = payload as Record<string, unknown>;
    if (
      !Number.isInteger(record.number) ||
      typeof record.url !== "string" ||
      record.url.length === 0
    ) {
      throw new N8nInvalidResponseError(
        "n8n delivery webhook must return { number, url }",
      );
    }

    return {
      number: record.number as number,
      url: record.url,
    };
  }
}
