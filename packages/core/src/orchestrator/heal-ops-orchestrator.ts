import type { Logger } from "@healops/shared";

import type { NormalizedErrorEvent } from "../events/normalized-error-event";
import type { AIProvider, Diagnosis, ProposedPatch } from "../interfaces/ai-provider";
import type { DeliveryProvider } from "../interfaces/delivery-provider";
import type { ExecutionProvider, VerificationResult } from "../interfaces/execution-provider";
import type { MonitoringProvider } from "../interfaces/monitoring-provider";
import type { NotificationProvider } from "../interfaces/notification-provider";
import type {
  CommitInfo,
  RepositoryFile,
  RepositoryProvider,
  RepositoryRef,
} from "../interfaces/repository-provider";
import type {
  InvestigationRecord,
  StorageProvider,
} from "../interfaces/storage-provider";
import type { InvestigationStatus } from "./investigation-status";

export interface AutonomyPolicy {
  /** Maximum verification/repair attempts before giving up. */
  maxRepairAttempts: number;
  /** `owner/name` allowlist. Empty means deny all. */
  allowedRepositories: string[];
  baseBranch: string;
}

export interface OrchestratorDependencies {
  monitoring: MonitoringProvider;
  repository: RepositoryProvider;
  delivery: DeliveryProvider;
  ai: AIProvider;
  execution: ExecutionProvider;
  storage: StorageProvider;
  notification?: NotificationProvider;
  logger: Logger;
  policy: AutonomyPolicy;
}

export interface IncomingEventResult {
  accepted: boolean;
  duplicate?: boolean;
  eventId?: string;
  investigationId?: string;
  reason?: string;
}

const FILE_PATH_PATTERN = /([\w./-]+\.(?:tsx?|jsx?|mjs|cjs))(?::\d+(?::\d+)?)?/g;

function repositoryRefFromId(repositoryId: string): RepositoryRef {
  const [owner, name] = repositoryId.split("/");
  if (!owner || !name) {
    throw new Error(`Invalid repositoryId (expected owner/name): ${repositoryId}`);
  }
  return { owner, name };
}

export class HealOpsOrchestrator {
  constructor(private readonly deps: OrchestratorDependencies) {}

  /**
   * Stage 1: verify, normalize, deduplicate, persist, and create an
   * investigation. Enqueueing the actual job is the caller's concern so the
   * core stays independent of any queue implementation.
   */
  async handleIncomingEvent(
    payload: unknown,
    headers: Record<string, string>,
  ): Promise<IncomingEventResult> {
    const { monitoring, storage, logger } = this.deps;

    const isValid = await monitoring.verifyWebhook(payload, headers);
    if (!isValid) {
      logger.warn("Rejected webhook with invalid signature", {
        provider: monitoring.getName(),
      });
      return { accepted: false, reason: "invalid_webhook_signature" };
    }

    const event = await monitoring.normalizeEvent(payload);

    const existing = await storage.findEventByFingerprint(
      event.provider,
      event.fingerprint,
    );
    if (existing) {
      logger.info("Duplicate error event ignored", {
        provider: event.provider,
        fingerprint: event.fingerprint,
      });
      return {
        accepted: true,
        duplicate: true,
        eventId: existing.externalEventId,
        reason: "duplicate",
      };
    }

    const saved = await storage.saveEvent(event);
    const investigation = await storage.createInvestigation(saved);

    logger.info("Investigation queued", {
      investigationId: investigation.id,
      provider: saved.provider,
      repositoryId: saved.repositoryId,
    });

    return {
      accepted: true,
      eventId: saved.externalEventId,
      investigationId: investigation.id,
    };
  }

  /**
   * Stage 2 only: gather source context and persist a structured diagnosis.
   * This is used while patch generation/verification providers are still being
   * built; it never calls the delivery provider.
   */
  async runDiagnosis(investigationId: string): Promise<InvestigationRecord> {
    const { storage, ai, logger } = this.deps;

    const investigation = await storage.getInvestigation(investigationId);
    if (!investigation) {
      throw new Error(`Investigation ${investigationId} not found`);
    }

    const event = investigation.event;
    if (!this.isRepositoryAllowed(event.repositoryId)) {
      logger.warn("Repository is not allowlisted", {
        investigationId,
        repositoryId: event.repositoryId,
      });
      return storage.updateInvestigation(investigationId, {
        status: "rejected",
        error: "repository_not_allowed",
      });
    }

    const repo = repositoryRefFromId(event.repositoryId);
    repo.ref = this.deps.policy.baseBranch;

    await storage.updateInvestigation(investigationId, {
      status: "investigating",
    });

    const context = await this.gatherContext(event, repo);
    const diagnosis = await ai.diagnose(context);

    logger.info("Diagnosis complete", {
      investigationId,
      category: diagnosis.category,
      confidence: diagnosis.confidence,
      suspectFiles: diagnosis.suspectFiles,
    });

    return storage.updateInvestigation(investigationId, {
      status: "diagnosed",
      diagnosis,
    });
  }

  /**
   * Stage 3 only: generate and persist a minimal patch from a stored diagnosis.
   * Verification and delivery are intentionally not called.
   */
  async runPatchGeneration(
    investigationId: string,
  ): Promise<InvestigationRecord> {
    const { storage, ai, logger } = this.deps;

    const investigation = await storage.getInvestigation(investigationId);
    if (!investigation) {
      throw new Error(`Investigation ${investigationId} not found`);
    }

    const event = investigation.event;
    if (!this.isRepositoryAllowed(event.repositoryId)) {
      logger.warn("Repository is not allowlisted", {
        investigationId,
        repositoryId: event.repositoryId,
      });
      return storage.updateInvestigation(investigationId, {
        status: "rejected",
        error: "repository_not_allowed",
      });
    }

    if (!investigation.diagnosis) {
      throw new Error(
        `Investigation ${investigationId} has no diagnosis to patch`,
      );
    }
    if (
      investigation.diagnosis.category === "infrastructure" ||
      investigation.diagnosis.category === "configuration"
    ) {
      logger.info("Diagnosis is non-code; refusing patch generation", {
        investigationId,
        category: investigation.diagnosis.category,
      });
      return storage.updateInvestigation(investigationId, {
        status: "rejected",
        error: `no_code_change:${investigation.diagnosis.category}`,
      });
    }
    if (investigation.patch) {
      return investigation;
    }

    const repo = repositoryRefFromId(event.repositoryId);
    repo.ref = this.deps.policy.baseBranch;
    const context = await this.gatherContext(event, repo);
    const patch = await ai.generatePatch({
      ...context,
      diagnosis: investigation.diagnosis,
    });

    logger.info("Patch generated", {
      investigationId,
      files: patch.files.length,
      regressionTests: patch.regressionTests.length,
    });

    return storage.updateInvestigation(investigationId, {
      status: "patch_generated",
      patch,
    });
  }

  /**
   * Stages 2-5: investigate, generate a patch, verify it in isolation, and
   * only then open a pull request.
   */
  async runInvestigation(investigationId: string): Promise<InvestigationRecord> {
    const { storage, ai, execution, repository, delivery, logger } = this.deps;

    const investigation = await storage.getInvestigation(investigationId);
    if (!investigation) {
      throw new Error(`Investigation ${investigationId} not found`);
    }

    const event = investigation.event;
    if (!this.isRepositoryAllowed(event.repositoryId)) {
      logger.warn("Repository is not allowlisted", {
        investigationId,
        repositoryId: event.repositoryId,
      });
      return storage.updateInvestigation(investigationId, {
        status: "rejected",
        error: "repository_not_allowed",
      });
    }

    const repo = repositoryRefFromId(event.repositoryId);
    // The base branch is trusted HealOps configuration. Never use
    // webhook-supplied release data as a checkout ref.
    repo.ref = this.deps.policy.baseBranch;

    await storage.updateInvestigation(investigationId, {
      status: "investigating",
    });

    const context = await this.gatherContext(event, repo);
    const diagnosis = await ai.diagnose(context);
    await storage.updateInvestigation(investigationId, {
      status: "diagnosed",
      diagnosis,
    });

    if (diagnosis.category === "infrastructure" || diagnosis.category === "configuration") {
      logger.info("Evidence points to a non-code issue; not forcing a patch", {
        investigationId,
        category: diagnosis.category,
      });
      return storage.updateInvestigation(investigationId, {
        status: "rejected",
        error: `no_code_change:${diagnosis.category}`,
      });
    }

    const patch = await ai.generatePatch({ ...context, diagnosis });
    await storage.updateInvestigation(investigationId, {
      status: "patch_generated",
      patch,
    });

    const verification = await this.verifyWithRetries(
      investigationId,
      repo,
      patch,
    );

    if (!verification || !verification.passed) {
      return storage.updateInvestigation(investigationId, {
        status: "verification_failed",
        verification,
      });
    }

    const pullRequest = await delivery.createPullRequest({
      investigationId,
      idempotencyKey: investigationId,
      repository: repo,
      baseBranch: this.deps.policy.baseBranch,
      headBranch: `healops/fix-${investigationId}`,
      title: `HealOps: ${diagnosis.summary}`,
      body: this.buildPullRequestBody(event, diagnosis, patch, verification),
      changes: [...patch.files, ...patch.regressionTests],
      commitMessage: `fix: ${diagnosis.summary}\n\nGenerated by HealOps from ${event.provider} event ${event.externalEventId}.`,
    });

    const updated = await storage.updateInvestigation(investigationId, {
      status: "pull_request_created",
      verification,
      pullRequest,
    });

    await this.deps.notification?.send({
      title: "HealOps opened a pull request",
      message: diagnosis.summary,
      level: "info",
      url: pullRequest.url,
      metadata: { investigationId },
    });

    return updated;
  }

  private isRepositoryAllowed(repositoryId: string): boolean {
    return this.deps.policy.allowedRepositories.includes(repositoryId);
  }

  private async gatherContext(
    event: NormalizedErrorEvent,
    repo: RepositoryRef,
  ): Promise<{ event: NormalizedErrorEvent; files: RepositoryFile[]; commits: CommitInfo[] }> {
    const paths = new Set<string>();
    for (const line of event.stackTrace) {
      for (const match of line.matchAll(FILE_PATH_PATTERN)) {
        if (match[1]) {
          paths.add(match[1]);
        }
      }
    }

    const files: RepositoryFile[] = [];
    for (const path of Array.from(paths).slice(0, 10)) {
      const file = await this.deps.repository.getFile(repo, path);
      if (file) {
        files.push(file);
      }
    }

    const commits = await this.deps.repository.getRecentCommits(repo, 10);
    return { event, files, commits };
  }

  private async verifyWithRetries(
    investigationId: string,
    repo: RepositoryRef,
    patch: ProposedPatch,
  ): Promise<VerificationResult | undefined> {
    const attempts = Math.max(1, this.deps.policy.maxRepairAttempts);
    let result: VerificationResult | undefined;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      await this.deps.storage.updateInvestigation(investigationId, {
        status: "verifying",
      });

      result = await this.deps.execution.verify({
        repository: repo,
        commit: repo.ref,
        patch,
      });

      if (result.passed) {
        return result;
      }

      this.deps.logger.warn("Verification attempt failed", {
        investigationId,
        attempt,
        attempts,
      });
    }

    return result;
  }

  private buildPullRequestBody(
    event: NormalizedErrorEvent,
    diagnosis: Diagnosis,
    patch: ProposedPatch,
    verification: VerificationResult,
  ): string {
    const changedFiles = [...patch.files, ...patch.regressionTests]
      .map((file) => `- ${file.path}`)
      .join("\n");

    return [
      "## HealOps automated fix",
      "",
      `**Monitoring event:** ${event.provider} \`${event.externalEventId}\``,
      `**Error:** ${event.message}`,
      "",
      "### Diagnosis",
      diagnosis.summary,
      "",
      `**Category:** ${diagnosis.category}`,
      `**Confidence:** ${Math.round(diagnosis.confidence * 100)}%`,
      "",
      "### Evidence",
      ...diagnosis.evidence.map((item) => `- ${item}`),
      "",
      "### Changed files",
      changedFiles || "- (none)",
      "",
      "### Verification",
      verification.passed ? "All checks passed." : "Checks failed.",
      "",
      "> Human review is required. HealOps never merges or deploys automatically.",
    ].join("\n");
  }
}

export type { InvestigationStatus };
