import type { NormalizedErrorEvent } from "../events/normalized-error-event";

export interface MonitoringProvider {
  getName(): string;

  verifyWebhook(
    payload: unknown,
    headers: Record<string, string>,
  ): Promise<boolean>;

  normalizeEvent(payload: unknown): Promise<NormalizedErrorEvent>;
}
