import type {
  AIProvider,
  CommitInfo,
  Diagnosis,
  ExecutionProvider,
  ProposedPatch,
  PullRequest,
  RepositoryFile,
  RepositoryProvider,
  RepositoryRef,
  VerificationResult,
} from "@healops/core";

/**
 * Placeholders for providers wired in on later days. Day 2 only needs the
 * ingestion pipeline, so investigation stages must never run yet.
 */
export class UnavailableRepositoryProvider implements RepositoryProvider {
  getName(): string {
    return "unavailable";
  }

  async getFile(
    _repository: RepositoryRef,
    _path: string,
  ): Promise<RepositoryFile | null> {
    return null;
  }

  async getRecentCommits(): Promise<CommitInfo[]> {
    return [];
  }

  async createPullRequest(): Promise<PullRequest> {
    throw new Error("Repository provider is not configured yet");
  }
}

export class UnavailableAIProvider implements AIProvider {
  getName(): string {
    return "unavailable";
  }

  async diagnose(): Promise<Diagnosis> {
    throw new Error("AI provider is not configured yet");
  }

  async generatePatch(): Promise<ProposedPatch> {
    throw new Error("AI provider is not configured yet");
  }
}

export class UnavailableExecutionProvider implements ExecutionProvider {
  getName(): string {
    return "unavailable";
  }

  async verify(): Promise<VerificationResult> {
    throw new Error("Execution provider is not configured yet");
  }
}
