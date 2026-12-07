import type { ProposedPatch } from "./ai-provider";
import type { RepositoryRef } from "./repository-provider";

export interface ExecutionInput {
  repository: RepositoryRef;
  commit?: string;
  patch: ProposedPatch;
  timeoutMs?: number;
}

export interface VerificationCommandResult {
  name: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface VerificationResult {
  passed: boolean;
  commands: VerificationCommandResult[];
  logs: string;
  durationMs: number;
}

export interface ExecutionProvider {
  getName(): string;

  verify(input: ExecutionInput): Promise<VerificationResult>;
}
