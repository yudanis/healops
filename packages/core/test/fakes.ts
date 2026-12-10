import type { Logger } from "@healops/shared";
import type {
  AIProvider,
  CommitInfo,
  DeliveryProvider,
  DeliveryRequest,
  Diagnosis,
  ExecutionInput,
  ExecutionProvider,
  InvestigationContext,
  InvestigationRecord,
  InvestigationUpdate,
  MonitoringProvider,
  NormalizedErrorEvent,
  ProposedPatch,
  PullRequest,
  RepositoryFile,
  RepositoryProvider,
  RepositoryRef,
  StorageProvider,
  VerificationResult,
} from "../src";

export class SilentLogger implements Logger {
  debug(): void {}

  info(): void {}

  warn(): void {}

  error(): void {}

  child(): Logger {
    return this;
  }
}

export class FakeMonitoringProvider implements MonitoringProvider {
  constructor(
    private readonly event: NormalizedErrorEvent,
    private readonly valid = true,
  ) {}

  getName(): string {
    return "fake";
  }

  async verifyWebhook(): Promise<boolean> {
    return this.valid;
  }

  async normalizeEvent(): Promise<NormalizedErrorEvent> {
    return this.event;
  }
}

export class InMemoryStorageProvider implements StorageProvider {
  readonly events = new Map<string, NormalizedErrorEvent>();
  readonly investigations = new Map<string, InvestigationRecord>();
  private sequence = 0;

  async saveEvent(event: NormalizedErrorEvent): Promise<NormalizedErrorEvent> {
    this.events.set(this.eventKey(event.provider, event.externalEventId), event);
    return event;
  }

  async findEventByFingerprint(
    provider: string,
    fingerprint: string,
  ): Promise<NormalizedErrorEvent | null> {
    for (const event of this.events.values()) {
      if (event.provider === provider && event.fingerprint === fingerprint) {
        return event;
      }
    }
    return null;
  }

  async createInvestigation(
    event: NormalizedErrorEvent,
  ): Promise<InvestigationRecord> {
    const stored = this.events.get(
      this.eventKey(event.provider, event.externalEventId),
    );
    if (!stored) {
      throw new Error("Cannot create investigation for an unsaved event");
    }

    const now = new Date();
    const investigation: InvestigationRecord = {
      id: `inv-${++this.sequence}`,
      event: stored,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };
    this.investigations.set(investigation.id, investigation);
    return investigation;
  }

  async getInvestigation(id: string): Promise<InvestigationRecord | null> {
    return this.investigations.get(id) ?? null;
  }

  async updateInvestigation(
    id: string,
    update: InvestigationUpdate,
  ): Promise<InvestigationRecord> {
    const existing = this.investigations.get(id);
    if (!existing) {
      throw new Error(`Investigation ${id} not found`);
    }

    const updated: InvestigationRecord = {
      ...existing,
      status: update.status ?? existing.status,
      diagnosis: update.diagnosis ?? existing.diagnosis,
      patch: update.patch ?? existing.patch,
      verification: update.verification ?? existing.verification,
      pullRequest: update.pullRequest ?? existing.pullRequest,
      error: update.error ?? existing.error,
      updatedAt: new Date(),
    };
    this.investigations.set(id, updated);
    return updated;
  }

  private eventKey(provider: string, externalEventId: string): string {
    return `${provider}:${externalEventId}`;
  }
}

export class FakeRepositoryProvider implements RepositoryProvider {
  readonly files = new Map<string, string>();
  commits: CommitInfo[] = [];
  readonly requestedFiles: string[] = [];

  getName(): string {
    return "fake";
  }

  async getFile(
    _repository: RepositoryRef,
    path: string,
  ): Promise<RepositoryFile | null> {
    this.requestedFiles.push(path);
    const content = this.files.get(path);
    if (content === undefined) {
      return null;
    }
    return { path, content };
  }

  async getRecentCommits(
    _repository: RepositoryRef,
    limit = 10,
  ): Promise<CommitInfo[]> {
    return this.commits.slice(0, limit);
  }
}

export class FakeDeliveryProvider implements DeliveryProvider {
  readonly pullRequests: DeliveryRequest[] = [];

  getName(): string {
    return "fake-delivery";
  }

  async createPullRequest(input: DeliveryRequest): Promise<PullRequest> {
    this.pullRequests.push(input);
    return {
      number: this.pullRequests.length,
      url: `https://example.test/pull/${this.pullRequests.length}`,
    };
  }
}

export class FakeAIProvider implements AIProvider {
  diagnoseCalls = 0;
  generatePatchCalls = 0;
  lastInvestigationContext?: InvestigationContext;
  lastPatchContext?: InvestigationContext & { diagnosis: Diagnosis };

  constructor(
    private readonly diagnosis: Diagnosis,
    private readonly patch: ProposedPatch,
  ) {}

  getName(): string {
    return "fake";
  }

  async diagnose(
    context: InvestigationContext,
  ): Promise<Diagnosis> {
    this.diagnoseCalls += 1;
    this.lastInvestigationContext = context;
    return this.diagnosis;
  }

  async generatePatch(
    context: InvestigationContext & { diagnosis: Diagnosis },
  ): Promise<ProposedPatch> {
    this.generatePatchCalls += 1;
    this.lastPatchContext = context;
    return this.patch;
  }
}

export class FakeExecutionProvider implements ExecutionProvider {
  readonly inputs: ExecutionInput[] = [];
  private readonly fallback: VerificationResult;

  constructor(private readonly results: VerificationResult[]) {
    this.fallback = makeVerificationResult(true);
  }

  getName(): string {
    return "fake";
  }

  async verify(input: ExecutionInput): Promise<VerificationResult> {
    this.inputs.push(input);
    const index = Math.min(this.inputs.length - 1, this.results.length - 1);
    return this.results[index] ?? this.fallback;
  }
}

export function makeEvent(
  overrides: Partial<NormalizedErrorEvent> = {},
): NormalizedErrorEvent {
  return {
    provider: "fake",
    externalEventId: "event-1",
    projectId: "project-1",
    repositoryId: "owner/repository",
    message: "TypeError: cannot read property of undefined",
    exceptionType: "TypeError",
    stackTrace: ["at handler (src/service.ts:10:2)"],
    fingerprint: "fake:event-1",
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    occurrenceCount: 1,
    environment: "test",
    release: "release-from-webhook",
    metadata: { source: "unit-test" },
    ...overrides,
  };
}

export function makeDiagnosis(
  overrides: Partial<Diagnosis> = {},
): Diagnosis {
  return {
    summary: "Handle missing session",
    category: "code_defect",
    confidence: 0.9,
    evidence: ["The stack trace points at src/service.ts"],
    suspectFiles: ["src/service.ts"],
    rootCause: "A nullable session is dereferenced",
    ...overrides,
  };
}

export function makePatch(
  overrides: Partial<ProposedPatch> = {},
): ProposedPatch {
  return {
    summary: "Guard null session",
    rationale: "Return early when the session is missing",
    files: [{ path: "src/service.ts", content: "export const fixed = true;\n" }],
    regressionTests: [
      { path: "src/service.test.ts", content: "test('fixed', () => {});\n" },
    ],
    ...overrides,
  };
}

export function makeVerificationResult(
  passed: boolean,
): VerificationResult {
  return {
    passed,
    commands: [
      {
        name: "test",
        command: "yarn test",
        exitCode: passed ? 0 : 1,
        stdout: "",
        stderr: passed ? "" : "failed",
        durationMs: 10,
      },
    ],
    logs: passed ? "ok" : "failed",
    durationMs: 10,
  };
}
