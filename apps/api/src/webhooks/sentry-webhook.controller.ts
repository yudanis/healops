import {
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from "@nestjs/common";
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

@Controller("webhooks/sentry")
export class SentryWebhookController {
  constructor(private readonly ingestion: IngestionService) {}

  @Post()
  @HttpCode(202)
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
