export interface RepositoryRef {
  owner: string;
  name: string;
  ref?: string;
}

export interface RepositoryFile {
  path: string;
  content: string;
}

export interface CommitInfo {
  sha: string;
  message: string;
  author?: string;
  date?: string;
  url?: string;
}

export interface CreatePullRequestInput {
  repository: RepositoryRef;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
  changes: RepositoryFile[];
  commitMessage: string;
}

export interface PullRequest {
  number: number;
  url: string;
}

export interface RepositoryProvider {
  getName(): string;

  getFile(
    repository: RepositoryRef,
    path: string,
  ): Promise<RepositoryFile | null>;

  getRecentCommits(
    repository: RepositoryRef,
    limit?: number,
  ): Promise<CommitInfo[]>;

  createPullRequest(input: CreatePullRequestInput): Promise<PullRequest>;
}
