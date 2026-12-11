import {
  Prisma,
  PrismaClient,
  type ErrorEvent as ErrorEventRow,
  type Investigation as InvestigationRow,
} from "@prisma/client";
import type {
  Diagnosis,
  InvestigationRecord,
  InvestigationStatus,
  InvestigationUpdate,
  NormalizedErrorEvent,
  ProposedPatch,
  PullRequest,
  StorageProvider,
  VerificationResult,
} from "@healops/core";

type InvestigationWithEvent = InvestigationRow & { event: ErrorEventRow };

function asJson<T>(value: Prisma.JsonValue | null): T | undefined {
  return value === null ? undefined : (value as unknown as T);
}

function toJsonInput(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === undefined
    ? Prisma.JsonNull
    : (value as Prisma.InputJsonValue);
}

/**
 * Prisma-backed storage provider usable by both the NestJS API and the worker.
 * It deliberately has no framework decorators or dependencies.
 */
export class PrismaStorageProvider implements StorageProvider {
  constructor(private readonly prisma: PrismaClient) {}

  async saveEvent(event: NormalizedErrorEvent): Promise<NormalizedErrorEvent> {
    const row = await this.prisma.errorEvent.create({
      data: {
        provider: event.provider,
        externalEventId: event.externalEventId,
        projectId: event.projectId,
        repositoryId: event.repositoryId,
        message: event.message,
        exceptionType: event.exceptionType ?? null,
        stackTrace: event.stackTrace,
        fingerprint: event.fingerprint,
        environment: event.environment ?? null,
        release: event.release ?? null,
        metadata: toJsonInput(event.metadata),
        occurrenceCount: event.occurrenceCount ?? null,
        firstSeenAt: event.firstSeenAt ?? null,
        lastSeenAt: event.lastSeenAt ?? null,
      },
    });

    return this.toEvent(row);
  }

  async findEventByFingerprint(
    provider: string,
    fingerprint: string,
  ): Promise<NormalizedErrorEvent | null> {
    const row = await this.prisma.errorEvent.findFirst({
      where: { provider, fingerprint },
      orderBy: { createdAt: "asc" },
    });

    return row ? this.toEvent(row) : null;
  }

  async createInvestigation(
    event: NormalizedErrorEvent,
  ): Promise<InvestigationRecord> {
    const eventRow = await this.prisma.errorEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider: event.provider,
          externalEventId: event.externalEventId,
        },
      },
    });

    if (!eventRow) {
      throw new Error(
        `Cannot create investigation: event ${event.provider}/${event.externalEventId} is not persisted`,
      );
    }

    const row = await this.prisma.investigation.create({
      data: { eventId: eventRow.id, status: "queued" },
      include: { event: true },
    });

    return this.toInvestigation(row);
  }

  async getInvestigation(id: string): Promise<InvestigationRecord | null> {
    const row = await this.prisma.investigation.findUnique({
      where: { id },
      include: { event: true },
    });

    return row ? this.toInvestigation(row) : null;
  }

  async updateInvestigation(
    id: string,
    update: InvestigationUpdate,
  ): Promise<InvestigationRecord> {
    const data: Prisma.InvestigationUpdateInput = {};

    if (update.status !== undefined) {
      data.status = update.status;
    }
    if (update.diagnosis !== undefined) {
      data.diagnosis = toJsonInput(update.diagnosis);
    }
    if (update.patch !== undefined) {
      data.patch = toJsonInput(update.patch);
    }
    if (update.verification !== undefined) {
      data.verification = toJsonInput(update.verification);
    }
    if (update.pullRequest !== undefined) {
      data.pullRequest = toJsonInput(update.pullRequest);
    }
    if (update.error !== undefined) {
      data.error = update.error;
    }

    const row = await this.prisma.investigation.update({
      where: { id },
      data,
      include: { event: true },
    });

    return this.toInvestigation(row);
  }

  private toEvent(row: ErrorEventRow): NormalizedErrorEvent {
    return {
      provider: row.provider,
      externalEventId: row.externalEventId,
      projectId: row.projectId,
      repositoryId: row.repositoryId,
      message: row.message,
      exceptionType: row.exceptionType ?? undefined,
      stackTrace: row.stackTrace,
      fingerprint: row.fingerprint,
      environment: row.environment ?? undefined,
      release: row.release ?? undefined,
      metadata: asJson<Record<string, unknown>>(row.metadata),
      occurrenceCount: row.occurrenceCount ?? undefined,
      firstSeenAt: row.firstSeenAt ?? undefined,
      lastSeenAt: row.lastSeenAt ?? undefined,
    };
  }

  private toInvestigation(row: InvestigationWithEvent): InvestigationRecord {
    return {
      id: row.id,
      event: this.toEvent(row.event),
      status: row.status as InvestigationStatus,
      diagnosis: asJson<Diagnosis>(row.diagnosis),
      patch: asJson<ProposedPatch>(row.patch),
      verification: asJson<VerificationResult>(row.verification),
      pullRequest: asJson<PullRequest>(row.pullRequest),
      error: row.error ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
