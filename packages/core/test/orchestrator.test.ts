import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  HealOpsOrchestrator,
  type Diagnosis,
  type NormalizedErrorEvent,
  type ProposedPatch,
  type VerificationResult,
} from "../src";
import {
  FakeAIProvider,
  FakeDeliveryProvider,
  FakeExecutionProvider,
  FakeMonitoringProvider,
  FakeRepositoryProvider,
  InMemoryStorageProvider,
  SilentLogger,
  makeDiagnosis,
  makeEvent,
  makePatch,
  makeVerificationResult,
} from "./fakes";

interface HarnessOptions {
  validWebhook?: boolean;
  event?: NormalizedErrorEvent;
  diagnosis?: Diagnosis;
  patch?: ProposedPatch;
  verificationResults?: VerificationResult[];
  allowedRepositories?: string[];
  maxRepairAttempts?: number;
  baseBranch?: string;
}

function createHarness(options: HarnessOptions = {}) {
  const event = options.event ?? makeEvent();
  const monitoring = new FakeMonitoringProvider(
    event,
    options.validWebhook ?? true,
  );
  const storage = new InMemoryStorageProvider();
  const repository = new FakeRepositoryProvider();
  repository.files.set("src/service.ts", "export const service = null;\n");
  const delivery = new FakeDeliveryProvider();
  const ai = new FakeAIProvider(
    options.diagnosis ?? makeDiagnosis(),
    options.patch ?? makePatch(),
  );
  const execution = new FakeExecutionProvider(
    options.verificationResults ?? [makeVerificationResult(true)],
  );

  const orchestrator = new HealOpsOrchestrator({
    monitoring,
    repository,
    delivery,
    ai,
    execution,
    storage,
    logger: new SilentLogger(),
    policy: {
      maxRepairAttempts: options.maxRepairAttempts ?? 2,
      allowedRepositories: options.allowedRepositories ?? [
        "owner/repository",
      ],
      baseBranch: options.baseBranch ?? "main",
    },
  });

  return { orchestrator, storage, repository, delivery, ai, execution, event };
}

describe("HealOpsOrchestrator.handleIncomingEvent", () => {
  it("rejects an invalid webhook without persisting anything", async () => {
    const harness = createHarness({ validWebhook: false });

    const result = await harness.orchestrator.handleIncomingEvent("{}", {});

    assert.equal(result.accepted, false);
    assert.equal(result.reason, "invalid_webhook_signature");
    assert.equal(harness.storage.events.size, 0);
    assert.equal(harness.storage.investigations.size, 0);
  });

  it("persists a valid event and creates a queued investigation", async () => {
    const harness = createHarness();

    const result = await harness.orchestrator.handleIncomingEvent("{}", {});

    assert.equal(result.accepted, true);
    assert.equal(result.eventId, "event-1");
    assert.ok(result.investigationId);

    const investigation = await harness.storage.getInvestigation(
      result.investigationId!,
    );
    assert.equal(investigation?.status, "queued");
    assert.equal(harness.storage.events.size, 1);
    assert.equal(harness.storage.investigations.size, 1);
  });

  it("deduplicates a recurring fingerprint", async () => {
    const harness = createHarness();

    const first = await harness.orchestrator.handleIncomingEvent("{}", {});
    const second = await harness.orchestrator.handleIncomingEvent("{}", {});

    assert.equal(first.accepted, true);
    assert.equal(first.duplicate, undefined);
    assert.equal(second.accepted, true);
    assert.equal(second.duplicate, true);
    assert.equal(second.reason, "duplicate");
    assert.equal(second.investigationId, undefined);
    assert.equal(harness.storage.events.size, 1);
    assert.equal(harness.storage.investigations.size, 1);
  });
});

describe("HealOpsOrchestrator.runInvestigation", () => {
  it("rejects a repository outside the allowlist", async () => {
    const harness = createHarness({
      allowedRepositories: ["someone/else"],
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runInvestigation(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "rejected");
    assert.equal(investigation.error, "repository_not_allowed");
    assert.equal(harness.ai.diagnoseCalls, 0);
    assert.equal(harness.delivery.pullRequests.length, 0);
  });

  it("stops without a patch when diagnosis is non-code", async () => {
    const harness = createHarness({
      diagnosis: makeDiagnosis({ category: "infrastructure" }),
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runInvestigation(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "rejected");
    assert.equal(investigation.error, "no_code_change:infrastructure");
    assert.equal(investigation.diagnosis?.category, "infrastructure");
    assert.equal(harness.ai.generatePatchCalls, 0);
    assert.equal(harness.execution.inputs.length, 0);
    assert.equal(harness.delivery.pullRequests.length, 0);
  });

  it("verifies a patch and hands the result to the delivery provider", async () => {
    const harness = createHarness();
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runInvestigation(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "pull_request_created");
    assert.equal(investigation.diagnosis?.summary, "Handle missing session");
    assert.equal(investigation.verification?.passed, true);
    assert.equal(investigation.pullRequest?.number, 1);
    assert.equal(harness.ai.diagnoseCalls, 1);
    assert.equal(harness.ai.generatePatchCalls, 1);
    assert.equal(
      harness.ai.lastInvestigationContext?.files[0]?.path,
      "src/service.ts",
    );

    const verificationInput = harness.execution.inputs[0];
    assert.equal(verificationInput?.repository.ref, "main");
    assert.equal(verificationInput?.commit, "main");
    assert.notEqual(verificationInput?.repository.ref, harness.event.release);

    const pullRequest = harness.delivery.pullRequests[0];
    assert.equal(pullRequest?.investigationId, incoming.investigationId);
    assert.equal(pullRequest?.idempotencyKey, incoming.investigationId);
    assert.equal(pullRequest?.baseBranch, "main");
    assert.equal(pullRequest?.headBranch, "healops/fix-inv-1");
    assert.deepEqual(
      pullRequest?.changes.map((file) => file.path),
      ["src/service.ts", "src/service.test.ts"],
    );
    assert.match(pullRequest?.commitMessage ?? "", /^fix: Handle missing session/);
  });

  it("retries verification and succeeds on a later attempt", async () => {
    const harness = createHarness({
      verificationResults: [
        makeVerificationResult(false),
        makeVerificationResult(true),
      ],
      maxRepairAttempts: 2,
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runInvestigation(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "pull_request_created");
    assert.equal(harness.execution.inputs.length, 2);
    assert.equal(harness.delivery.pullRequests.length, 1);
  });

  it("records a failed verification and never opens a pull request", async () => {
    const harness = createHarness({
      verificationResults: [makeVerificationResult(false)],
      maxRepairAttempts: 2,
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runInvestigation(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "verification_failed");
    assert.equal(investigation.verification?.passed, false);
    assert.equal(harness.execution.inputs.length, 2);
    assert.equal(harness.delivery.pullRequests.length, 0);
  });
});

describe("HealOpsOrchestrator.runDiagnosis", () => {
  it("persists a diagnosis without generating a patch or PR", async () => {
    const harness = createHarness();
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runDiagnosis(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "diagnosed");
    assert.equal(investigation.diagnosis?.summary, "Handle missing session");
    assert.equal(harness.ai.diagnoseCalls, 1);
    assert.equal(harness.ai.generatePatchCalls, 0);
    assert.equal(harness.execution.inputs.length, 0);
    assert.equal(harness.delivery.pullRequests.length, 0);
    assert.equal(
      harness.ai.lastInvestigationContext?.files[0]?.path,
      "src/service.ts",
    );
  });

  it("rejects a repository outside the allowlist before diagnosis", async () => {
    const harness = createHarness({
      allowedRepositories: ["someone/else"],
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    const investigation = await harness.orchestrator.runDiagnosis(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "rejected");
    assert.equal(investigation.error, "repository_not_allowed");
    assert.equal(harness.ai.diagnoseCalls, 0);
  });
});

describe("HealOpsOrchestrator.runPatchGeneration", () => {
  it("persists a patch without verifying or opening a PR", async () => {
    const harness = createHarness();
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});
    await harness.orchestrator.runDiagnosis(incoming.investigationId!);

    const investigation = await harness.orchestrator.runPatchGeneration(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "patch_generated");
    assert.equal(investigation.patch?.summary, "Guard null session");
    assert.equal(harness.ai.generatePatchCalls, 1);
    assert.equal(
      harness.ai.lastPatchContext?.diagnosis.summary,
      "Handle missing session",
    );
    assert.equal(harness.execution.inputs.length, 0);
    assert.equal(harness.delivery.pullRequests.length, 0);
  });

  it("refuses to patch a non-code diagnosis", async () => {
    const harness = createHarness({
      diagnosis: makeDiagnosis({ category: "configuration" }),
    });
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});
    await harness.orchestrator.runDiagnosis(incoming.investigationId!);

    const investigation = await harness.orchestrator.runPatchGeneration(
      incoming.investigationId!,
    );

    assert.equal(investigation.status, "rejected");
    assert.equal(investigation.error, "no_code_change:configuration");
    assert.equal(harness.ai.generatePatchCalls, 0);
  });

  it("requires a stored diagnosis", async () => {
    const harness = createHarness();
    const incoming = await harness.orchestrator.handleIncomingEvent("{}", {});

    await assert.rejects(
      () =>
        harness.orchestrator.runPatchGeneration(incoming.investigationId!),
      /has no diagnosis/,
    );
    assert.equal(harness.ai.generatePatchCalls, 0);
  });
});
