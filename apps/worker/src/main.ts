import IORedis from "ioredis";
import { createLogger, loadConfig } from "@healops/shared";

import {
  INVESTIGATION_QUEUE,
  createInvestigationWorker,
  type InvestigationJobData,
  type InvestigationJobResult,
} from "./queue";

const config = loadConfig();
const logger = createLogger("worker");

const connection = new IORedis(config.redis.url, {
  maxRetriesPerRequest: null,
});

connection.on("error", (error: Error) => {
  logger.error("Redis connection error", { error: error.message });
});

const worker = createInvestigationWorker(
  connection,
  async (job): Promise<InvestigationJobResult> => {
    const data = job.data as InvestigationJobData;
    logger.info("Processing investigation job (stub)", {
      jobId: job.id,
      investigationId: data.investigationId,
      repositoryId: data.event.repositoryId,
    });

    // Day 2/3: wire concrete providers into HealOpsOrchestrator and call
    // runInvestigation() here.
    return { investigationId: data.investigationId, status: "queued" };
  },
);

worker.on("error", (error) => {
  logger.error("Investigation worker error", { error: error.message });
});

worker.on("failed", (job, error) => {
  logger.error("Investigation job failed", {
    jobId: job?.id,
    error: error.message,
  });
});

worker.on("completed", (job) => {
  logger.info("Investigation job completed", { jobId: job.id });
});

async function shutdown(signal: string): Promise<void> {
  logger.info("Worker shutting down", { signal });
  await worker.close();
  await connection.quit();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

logger.info("HealOps worker listening", {
  queue: INVESTIGATION_QUEUE,
  redis: config.redis.url,
});
