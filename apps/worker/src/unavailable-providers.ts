import type {
  DeliveryProvider,
  DeliveryRequest,
  ExecutionProvider,
  MonitoringProvider,
  NormalizedErrorEvent,
  PullRequest,
  VerificationResult,
} from "@healops/core";

/**
 * The diagnosis stage does not use monitoring, execution, or delivery. These
 * placeholders make the worker's dependency graph explicit and fail loudly if
 * a future stage is called before it is implemented.
 */
export class UnavailableMonitoringProvider implements MonitoringProvider {
  getName(): string {
    return "unavailable";
  }

  async verifyWebhook(): Promise<boolean> {
    throw new Error("Monitoring provider is not configured in the worker");
  }

  async normalizeEvent(): Promise<NormalizedErrorEvent> {
    throw new Error("Monitoring provider is not configured in the worker");
  }
}

export class UnavailableExecutionProvider implements ExecutionProvider {
  getName(): string {
    return "unavailable";
  }

  async verify(): Promise<VerificationResult> {
    throw new Error("Execution provider is not configured in the worker");
  }
}

export class UnavailableDeliveryProvider implements DeliveryProvider {
  getName(): string {
    return "unavailable";
  }

  async createPullRequest(_input: DeliveryRequest): Promise<PullRequest> {
    throw new Error("Delivery provider is not wired into the worker yet");
  }
}
