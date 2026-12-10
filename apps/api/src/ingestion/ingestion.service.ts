import { Injectable } from "@nestjs/common";
import {
  HealOpsOrchestrator,
  type IncomingEventResult,
} from "@healops/core";
import { SentryMonitoringProvider } from "@healops/monitoring-sentry";
import { createLogger, loadConfig } from "@healops/shared";

import { QueueService } from "../queue/queue.service";
import { PrismaStorageService } from "../storage/prisma-storage.service";
import {
  UnavailableAIProvider,
  UnavailableDeliveryProvider,
  UnavailableExecutionProvider,
  UnavailableRepositoryProvider,
} from "./unavailable-providers";

@Injectable()
export class IngestionService {
  private readonly orchestrator: HealOpsOrchestrator;

  constructor(
    private readonly storage: PrismaStorageService,
    private readonly queue: QueueService,
  ) {
    const config = loadConfig();

    this.orchestrator = new HealOpsOrchestrator({
      monitoring: new SentryMonitoringProvider({
        clientSecret: config.sentry.clientSecret,
        webhookSecret: config.sentry.webhookSecret,
        projectRepositories: config.sentry.projectRepositories,
        defaultRepositoryId: config.sentry.defaultRepositoryId,
      }),
      repository: new UnavailableRepositoryProvider(),
      delivery: new UnavailableDeliveryProvider(),
      ai: new UnavailableAIProvider(),
      execution: new UnavailableExecutionProvider(),
      storage,
      logger: createLogger("ingestion"),
      policy: {
        maxRepairAttempts: 2,
        allowedRepositories: config.github.allowedRepositories,
        baseBranch: config.github.baseBranch,
      },
    });
  }

  async ingest(
    rawBody: string,
    headers: Record<string, string>,
  ): Promise<IncomingEventResult> {
    const result = await this.orchestrator.handleIncomingEvent(rawBody, headers);

    if (result.accepted && !result.duplicate && result.investigationId) {
      const investigation = await this.storage.getInvestigation(
        result.investigationId,
      );

      if (investigation) {
        await this.queue.enqueue({
          investigationId: investigation.id,
          event: investigation.event,
        });
      }
    }

    return result;
  }
}
