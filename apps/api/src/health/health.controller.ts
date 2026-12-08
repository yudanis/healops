import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";

@ApiTags("health")
@Controller("health")
export class HealthController {
  @Get()
  @ApiOperation({ summary: "Liveness probe" })
  @ApiOkResponse({
    description: "The API process is running.",
    schema: {
      type: "object",
      properties: {
        status: { type: "string", example: "ok" },
        service: { type: "string", example: "healops-api" },
        timestamp: {
          type: "string",
          format: "date-time",
          example: "2026-12-08T10:00:00.000Z",
        },
      },
    },
  })
  check(): { status: string; service: string; timestamp: string } {
    return {
      status: "ok",
      service: "healops-api",
      timestamp: new Date().toISOString(),
    };
  }
}
