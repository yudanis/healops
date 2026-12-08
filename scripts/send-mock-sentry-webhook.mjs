#!/usr/bin/env node
/**
 * Sends a signed mock Sentry webhook to the local HealOps API.
 *
 * Usage:
 *   yarn webhook:mock
 *
 * Reads PORT, SENTRY_WEBHOOK_SECRET, and optional HEALOPS_API_URL from .env.
 */
import { createHmac } from "node:crypto";

const baseUrl =
  process.env.HEALOPS_API_URL ??
  `http://localhost:${process.env.PORT ?? "4000"}`;
const secret = process.env.SENTRY_WEBHOOK_SECRET?.trim();
const placeholderSecret = !secret || ["change-me", "changeme", "test"].includes(
  secret.toLowerCase(),
);

if (placeholderSecret) {
  console.error(
    "Set a non-placeholder SENTRY_WEBHOOK_SECRET in .env before running yarn webhook:mock.",
  );
  process.exit(1);
}

const eventId = `evt-mock-${Date.now()}`;

const payload = {
  action: "created",
  installation: { uuid: "mock-installation" },
  data: {
    issue: {
      id: `mock-issue-${Date.now()}`,
      title: "DemoNullSessionError: null session",
      project: { id: "1", slug: "cubetimer", name: "CubeTimer" },
      count: 1,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      level: "error",
      culprit: "saveSolve",
    },
    event: {
      event_id: eventId,
      timestamp: new Date().toISOString(),
      title: "DemoNullSessionError: null session",
      message: "null session accessed while saving a solve",
      fingerprint: ["demo-null-session"],
      environment: "production",
      release: "cubetimer@0.1.0",
      exception: {
        values: [
          {
            type: "DemoNullSessionError",
            value: "null session",
            stacktrace: {
              frames: [
                {
                  function: "saveSolve",
                  filename: "apps/api/src/solves/solves.service.ts",
                  lineno: 42,
                  colno: 7,
                },
              ],
            },
          },
        ],
      },
      tags: { repository: "yudanis/cubetimer" },
    },
  },
};

const body = JSON.stringify(payload);
const signature = createHmac("sha256", secret).update(body).digest("hex");
const url = `${baseUrl}/webhooks/sentry`;

const response = await fetch(url, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "sentry-hook-signature": signature,
  },
  body,
});

console.log(`POST ${url}`);
console.log(`status: ${response.status}`);
console.log(await response.text());

if (!response.ok) {
  process.exit(1);
}
