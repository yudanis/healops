import type { NormalizedErrorEvent } from "../events/normalized-error-event";
import type { InvestigationStatus } from "../orchestrator/investigation-status";
import type { Diagnosis, ProposedPatch } from "./ai-provider";
import type { VerificationResult } from "./execution-provider";
import type { PullRequest } from "./repository-provider";

export interface InvestigationRecord {
  id: string;
  event: NormalizedErrorEvent;
  status: InvestigationStatus;
  diagnosis?: Diagnosis;
  patch?: ProposedPatch;
  verification?: VerificationResult;
  pullRequest?: PullRequest;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvestigationUpdate {
  status?: InvestigationStatus;
  diagnosis?: Diagnosis;
  patch?: ProposedPatch;
  verification?: VerificationResult;
  pullRequest?: PullRequest;
  error?: string;
}

export interface StorageProvider {
  saveEvent(event: NormalizedErrorEvent): Promise<NormalizedErrorEvent>;

  findEventByFingerprint(
    provider: string,
    fingerprint: string,
  ): Promise<NormalizedErrorEvent | null>;

  createInvestigation(
    event: NormalizedErrorEvent,
  ): Promise<InvestigationRecord>;

  getInvestigation(id: string): Promise<InvestigationRecord | null>;

  updateInvestigation(
    id: string,
    update: InvestigationUpdate,
  ): Promise<InvestigationRecord>;
}
