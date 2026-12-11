import { Module } from "@nestjs/common";

import { HealthController } from "./health/health.controller";
import { IngestionService } from "./ingestion/ingestion.service";
import { InvestigationsController } from "./investigations/investigations.controller";
import { PrismaService } from "./prisma/prisma.service";
import { QueueService } from "./queue/queue.service";
import { PrismaStorageService } from "./storage/prisma-storage.service";
import { SentryWebhookController } from "./webhooks/sentry-webhook.controller";

@Module({
  controllers: [
    HealthController,
    SentryWebhookController,
    InvestigationsController,
  ],
  providers: [
    PrismaService,
    PrismaStorageService,
    QueueService,
    IngestionService,
  ],
  exports: [PrismaService, PrismaStorageService, QueueService],
})
export class AppModule {}
