import {
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from "@nestjs/common";
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { Request } from "express";

import { IngestionService } from "../ingestion/ingestion.service";

function normalizeHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      result[key] = value.join(",");
    } else if (typeof value === "string") {
      result[key] = value;
    }
  }

  return result;
}

@ApiTags("webhooks")
@Controller("webhooks/sentry")
export class SentryWebhookController {
  constructor(private readonly ingestion: IngestionService) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: "Receive a Sentry webhook",
    description:
      "Verifies the HMAC-SHA256 signature, normalizes the Sentry payload, persists a deduplicated error event, creates an investigation, and enqueues a BullMQ job.",
  })
  @ApiHeader({
    name: "sentry-hook-signature",
    required: true,
    description:
      "HMAC-SHA256 hex digest of the raw request body, using SENTRY_WEBHOOK_SECRET.",
  })
  @ApiBody({
    description: "Raw Sentry issue-alert webhook payload.",
    schema: {
      type: "object",
      example: {
        action: "created",
        installation: { uuid: "test-installation" },
        data: {
          issue: {
            id: "test-issue-1",
            title: "DemoNullSessionError: null session",
            project: { id: "1", slug: "cubetimer", name: "CubeTimer" },
            count: 3,
          },
          event: {
            event_id: "evt-test-1",
            title: "DemoNullSessionError: null session",
            fingerprint: ["demo-null-session"],
            environment: "production",
            release: "cubetimer@0.1.0",
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: "Webhook accepted (or ignored as a duplicate).",
    schema: {
      type: "object",
      properties: {
        accepted: { type: "boolean", example: true },
        duplicate: { type: "boolean", example: false },
        eventId: { type: "string", example: "evt-test-1" },
        investigationId: { type: "string", example: "cmxcpqcah000229v8exfdogcs" },
        reason: { type: "string", example: "duplicate" },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: "Invalid or missing webhook signature.",
    schema: {
      type: "object",
      properties: {
        accepted: { type: "boolean", example: false },
        reason: { type: "string", example: "invalid_webhook_signature" },
      },
    },
  })
  async receive(@Req() request: RawBodyRequest<Request>) {
    const rawBody = request.rawBody
      ? request.rawBody.toString("utf8")
      : JSON.stringify(request.body ?? {});
    const headers = normalizeHeaders(request.headers);

    const result = await this.ingestion.ingest(rawBody, headers);

    if (!result.accepted) {
      throw new UnauthorizedException({
        accepted: false,
        reason: result.reason ?? "rejected",
      });
    }

    return result;
  }
}
