export type InvestigationStatus =
  | "received"
  | "queued"
  | "investigating"
  | "diagnosed"
  | "patch_generated"
  | "verifying"
  | "verification_failed"
  | "ready_for_review"
  | "pull_request_created"
  | "rejected";
