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
}
