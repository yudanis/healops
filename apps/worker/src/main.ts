import IORedis from "ioredis";
import { PrismaClient } from "@prisma/client";
import { HealOpsOrchestrator } from "@healops/core";
import { OpenAiProvider } from "@healops/ai-openai";
import { GitHubRepositoryProvider } from "@healops/repository-github";
import { PrismaStorageProvider } from "@healops/storage-prisma";
import { createLogger, loadConfig } from "@healops/shared";

import {
  INVESTIGATION_QUEUE,
  createInvestigationWorker,
  type InvestigationJobData,
  type InvestigationJobResult,
} from "./queue";
import {
  UnavailableDeliveryProvider,
  UnavailableExecutionProvider,
  UnavailableMonitoringProvider,
} from "./unavailable-providers";

const config = loadConfig();
const logger = createLogger("worker");

if (!config.openai.apiKey) {
  logger.warn("OPENAI_API_KEY is not set; diagnosis jobs will fail");
}
if (config.github.allowedRepositories.length === 0) {
  logger.warn("GITHUB_ALLOWED_REPOSITORIES is empty; all repositories will be rejected");
}

const prisma = new PrismaClient();
const storage = new PrismaStorageProvider(prisma);
const repository = new GitHubRepositoryProvider({
  token: config.github.token,
  allowedRepositories: config.github.allowedRepositories,
  apiUrl: config.github.apiUrl,
  timeoutMs: config.github.timeoutMs,
});
const ai = new OpenAiProvider({
  apiKey: config.openai.apiKey ?? "",
  model: config.openai.model,
  baseUrl: config.openai.baseUrl,
  timeoutMs: config.openai.timeoutMs,
});

const orchestrator = new HealOpsOrchestrator({
  monitoring: new UnavailableMonitoringProvider(),
  repository,
  delivery: new UnavailableDeliveryProvider(),
  ai,
  execution: new UnavailableExecutionProvider(),
  storage,
  logger,
  policy: {
    maxRepairAttempts: 2,
    allowedRepositories: config.github.allowedRepositories,
    baseBranch: config.github.baseBranch,
  },
});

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
    logger.info("Running diagnosis", {
      jobId: job.id,
      investigationId: data.investigationId,
      repositoryId: data.event.repositoryId,
    });

    try {
      const diagnosed = await orchestrator.runDiagnosis(
        data.investigationId,
      );
      logger.info("Diagnosis persisted", {
        investigationId: diagnosed.id,
        status: diagnosed.status,
        category: diagnosed.diagnosis?.category,
        confidence: diagnosed.diagnosis?.confidence,
      });

      const investigation = await orchestrator.runPatchGeneration(
        diagnosed.id,
      );
      logger.info("Patch stage finished", {
        investigationId: investigation.id,
        status: investigation.status,
        files: investigation.patch?.files.length,
        regressionTests: investigation.patch?.regressionTests.length,
      });
      return {
        investigationId: investigation.id,
        status: investigation.status,
      };
    } catch (error) {
      const message = (
        error instanceof Error ? error.message : String(error)
      ).slice(0, 2_000);
      logger.error("Diagnosis failed", {
        jobId: job.id,
        investigationId: data.investigationId,
        error: message,
      });
      await storage
        .updateInvestigation(data.investigationId, {
          status: "rejected",
          error: `investigation_failed:${message}`,
        })
        .catch((updateError: unknown) => {
          logger.error("Failed to record investigation failure", {
            investigationId: data.investigationId,
            error:
              updateError instanceof Error
                ? updateError.message
                : String(updateError),
          });
        });
      throw error;
    }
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
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

logger.info("HealOps worker listening", {
  queue: INVESTIGATION_QUEUE,
  redis: config.redis.url,
});
