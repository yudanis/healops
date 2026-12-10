import type { RepositoryFile, RepositoryRef } from "./repository-provider";

export interface CreatePullRequestInput {
  repository: RepositoryRef;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
  changes: RepositoryFile[];
  commitMessage: string;
}

export interface DeliveryRequest extends CreatePullRequestInput {
  investigationId: string;
  /** Stable key so an external delivery workflow can deduplicate retries. */
  idempotencyKey: string;
}

export interface PullRequest {
  number: number;
  url: string;
}

export interface DeliveryProvider {
  getName(): string;

  createPullRequest(input: DeliveryRequest): Promise<PullRequest>;
}
