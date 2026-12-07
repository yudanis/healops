import type { IssueCategory, NormalizedErrorEvent } from "../events/normalized-error-event";
import type { CommitInfo, RepositoryFile } from "./repository-provider";

export interface Diagnosis {
  summary: string;
  category: IssueCategory;
  /** 0..1 confidence reported by the model. */
  confidence: number;
  evidence: string[];
  suspectFiles: string[];
  rootCause?: string;
}

export interface PatchFile {
  path: string;
  content: string;
}

export interface ProposedPatch {
  summary: string;
  rationale: string;
  files: PatchFile[];
  regressionTests: PatchFile[];
}

export interface InvestigationContext {
  event: NormalizedErrorEvent;
  files: RepositoryFile[];
  commits: CommitInfo[];
}

export interface AIProvider {
  getName(): string;

  diagnose(context: InvestigationContext): Promise<Diagnosis>;

  generatePatch(
    context: InvestigationContext & { diagnosis: Diagnosis },
  ): Promise<ProposedPatch>;
}
