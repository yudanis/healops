import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  MonitoringProvider,
  NormalizedErrorEvent,
} from "@healops/core";

export interface SentryMonitoringProviderOptions {
  /** Secret attached to Sentry's internal integration webhook. */
  webhookSecret?: string;
  /** Legacy Sentry client secret, used as a fallback for verification. */
  clientSecret?: string;
  /** Map of Sentry project slug to `owner/name` repository id. */
  projectRepositories?: Record<string, string>;
  /** Fallback repository when the project is not mapped. */
  defaultRepositoryId?: string;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as JsonRecord;
  }
  return undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asIdString(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function extractProjectSlugFromUrl(value: unknown): string | undefined {
  const raw = asString(value);
  if (!raw) {
    return undefined;
  }
  const match = raw.match(/\/projects\/[^/]+\/([^/]+)\//);
  return match?.[1];
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function getPath(root: unknown, ...path: string[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    const record = asRecord(current);
    if (!record) {
      return undefined;
    }
    current = record[key];
  }
  return current;
}

function parseDate(value: unknown): Date | undefined {
  const raw = asString(value);
  if (!raw) {
    return undefined;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Sentry implementation of the monitoring provider contract.
 *
 * Webhook payloads are untrusted input. Normalization only reads data and
 * never follows instructions embedded in messages or stack traces.
 */
export class SentryMonitoringProvider implements MonitoringProvider {
  constructor(
    private readonly options: SentryMonitoringProviderOptions = {},
  ) {}

  getName(): string {
    return "sentry";
  }

  async verifyWebhook(
    payload: unknown,
    headers: Record<string, string>,
  ): Promise<boolean> {
    const secret = this.options.webhookSecret ?? this.options.clientSecret;
    if (!secret) {
      return false;
    }

    const signature = this.getHeader(headers, "sentry-hook-signature");
    if (!signature) {
      return false;
    }

    const expected = createHmac("sha256", secret)
      .update(this.toRawBody(payload))
      .digest("hex");

    const expectedBuffer = Buffer.from(expected, "utf8");
    const receivedBuffer = Buffer.from(signature, "utf8");

    if (expectedBuffer.length !== receivedBuffer.length) {
      return false;
    }

    return timingSafeEqual(expectedBuffer, receivedBuffer);
  }

  async normalizeEvent(payload: unknown): Promise<NormalizedErrorEvent> {
    const root = this.parsePayload(payload);
    const data = asRecord(root.data) ?? root;
    const issue = asRecord(data.issue) ?? asRecord(root.issue);
    const event = asRecord(data.event) ?? asRecord(root.event);
    const action = asString(root.action);

    const exceptionValues = getPath(event, "exception", "values");
    const firstException = asRecord(asArray(exceptionValues)[0]);
    const frames = asArray(getPath(firstException, "stacktrace", "frames"));

    const stackTrace = frames.map((frame) => {
      const record = asRecord(frame) ?? {};
      const fn =
        asString(record.function) ?? asString(record.symbol) ?? "anonymous";
      const file =
        asString(record.filename) ?? asString(record.abs_path) ?? "unknown";
      const line = asNumber(record.lineno) ?? 0;
      const column = asNumber(record.colno) ?? 0;
      return `${fn} (${file}:${line}:${column})`;
    });

    const project = asRecord(issue?.project) ?? asRecord(event?.project);
    const projectSlug =
      asString(project?.slug) ??
      asString(event?.project_slug) ??
      asString(project?.name) ??
      extractProjectSlugFromUrl(event?.url) ??
      extractProjectSlugFromUrl(event?.web_url);
    const projectId =
      asString(project?.id) ??
      asString(event?.project_id) ??
      asIdString(event?.project) ??
      projectSlug ??
      "unknown";

    const tags = asRecord(event?.tags);
    const repositoryId =
      asString(tags?.repository) ??
      (projectSlug
        ? this.options.projectRepositories?.[projectSlug]
        : undefined) ??
      this.options.defaultRepositoryId ??
      "unknown/unknown";

    const fingerprintValue = event?.fingerprint;
    const rawFingerprint = Array.isArray(fingerprintValue)
      ? fingerprintValue.map(String).join("|")
      : (asString(fingerprintValue) ??
        asString(issue?.id) ??
        asString(event?.event_id) ??
        "unknown-fingerprint");
    // Scope fingerprints by project so the same error in the web and server
    // projects is tracked as two independent investigations.
    const fingerprint = `${projectSlug ?? projectId}:${rawFingerprint}`;

    const message =
      asString(event?.title) ??
      asString(event?.message) ??
      asString(issue?.title) ??
      asString(getPath(issue, "metadata", "value")) ??
      "Unknown Sentry error";

    const externalEventId =
      asString(event?.event_id) ??
      asString(event?.id) ??
      asString(issue?.id) ??
      `sentry-${Date.now()}`;

    return {
      provider: this.getName(),
      externalEventId,
      projectId,
      repositoryId,
      message,
      exceptionType:
        asString(firstException?.type) ??
        asString(getPath(issue, "metadata", "type")),
      stackTrace,
      fingerprint,
      firstSeenAt:
        parseDate(issue?.firstSeen) ?? parseDate(event?.timestamp),
      lastSeenAt: parseDate(issue?.lastSeen),
      occurrenceCount: asNumber(issue?.count) ?? asNumber(event?.count),
      environment: asString(event?.environment),
      release: asString(event?.release),
      metadata: {
        action,
        projectSlug,
        level: asString(issue?.level),
        culprit: asString(issue?.culprit),
        permalink: asString(issue?.permalink) ?? asString(event?.web_url),
      },
    };
  }

  private parsePayload(payload: unknown): JsonRecord {
    if (Buffer.isBuffer(payload)) {
      return this.parsePayload(payload.toString("utf8"));
    }

    if (typeof payload === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        throw new Error("Invalid Sentry webhook payload: not valid JSON");
      }
      const record = asRecord(parsed);
      if (!record) {
        throw new Error("Invalid Sentry webhook payload: expected an object");
      }
      return record;
    }

    const record = asRecord(payload);
    if (!record) {
      throw new Error("Invalid Sentry webhook payload: expected an object");
    }
    return record;
  }

  private toRawBody(payload: unknown): Buffer | string {
    if (Buffer.isBuffer(payload)) {
      return payload;
    }
    if (typeof payload === "string") {
      return payload;
    }
    return JSON.stringify(payload);
  }

  private getHeader(
    headers: Record<string, string>,
    name: string,
  ): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) {
        return value;
      }
    }
    return undefined;
  }
}
