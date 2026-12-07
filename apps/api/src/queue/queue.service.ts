import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import {
  INVESTIGATION_QUEUE,
  type InvestigationJobData,
} from "@healops/core";
import { createLogger, loadConfig } from "@healops/shared";

@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger("queue");
  private connection?: IORedis;
  private queue?: Queue<InvestigationJobData>;

  onModuleInit(): void {
    const config = loadConfig();
    this.connection = new IORedis(config.redis.url, {
      maxRetriesPerRequest: null,
    });
    this.connection.on("error", (error: Error) => {
      this.logger.error("Redis connection error", { error: error.message });
    });

    this.queue = new Queue<InvestigationJobData>(INVESTIGATION_QUEUE, {
      connection: this.connection,
    });
  }

  async enqueue(data: InvestigationJobData): Promise<void> {
    if (!this.queue) {
      throw new Error("Queue is not initialized");
    }

    await this.queue.add("investigate", data, {
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    this.connection?.disconnect();
  }
}
