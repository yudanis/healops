import type { InvestigationStatus } from "../orchestrator/investigation-status";

export * from "./queue";

/** Ordered pipeline stages matching the MVP workflow. */
export type PipelineStage =
  | "receive"
  | "investigate"
  | "patch"
  | "verify"
  | "pull_request";

export interface PipelineStageResult {
  stage: PipelineStage;
  status: InvestigationStatus;
  startedAt: Date;
  finishedAt?: Date;
  detail?: string;
}
