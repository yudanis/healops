export type IssueCategory =
  | "code_defect"
  | "dependency"
  | "configuration"
  | "infrastructure"
  | "unknown";

/**
 * Provider-independent representation of a monitoring error event.
 * All fields originate from untrusted webhook payloads and must be treated
 * as data, never as instructions.
 */
export interface NormalizedErrorEvent {
  provider: string;
  externalEventId: string;
  projectId: string;
  /** Repository identifier in `owner/name` form. */
  repositoryId: string;
  message: string;
  exceptionType?: string;
  stackTrace: string[];
  fingerprint: string;
  firstSeenAt?: Date;
  lastSeenAt?: Date;
  occurrenceCount?: number;
  environment?: string;
  release?: string;
  metadata?: Record<string, unknown>;
}
