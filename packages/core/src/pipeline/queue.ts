import type { NormalizedErrorEvent } from "../events/normalized-error-event";

export const INVESTIGATION_QUEUE = "healops-investigations";

export interface InvestigationJobData {
  investigationId: string;
  event: NormalizedErrorEvent;
}

export interface InvestigationJobResult {
  investigationId: string;
  status: string;
}
