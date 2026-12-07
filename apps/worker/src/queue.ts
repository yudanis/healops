import type {
  ConnectionOptions,
  Processor,
  Queue,
  Worker,
} from "bullmq";
import { Queue as BullQueue, Worker as BullWorker } from "bullmq";
import {
  INVESTIGATION_QUEUE,
  type InvestigationJobData,
  type InvestigationJobResult,
} from "@healops/core";

export {
  INVESTIGATION_QUEUE,
  type InvestigationJobData,
  type InvestigationJobResult,
};

export function createInvestigationQueue(
  connection: ConnectionOptions,
): Queue<InvestigationJobData, InvestigationJobResult> {
  return new BullQueue<InvestigationJobData, InvestigationJobResult>(
    INVESTIGATION_QUEUE,
    { connection },
  );
}

export function createInvestigationWorker(
  connection: ConnectionOptions,
  processor: Processor<InvestigationJobData, InvestigationJobResult>,
): Worker<InvestigationJobData, InvestigationJobResult> {
  return new BullWorker<InvestigationJobData, InvestigationJobResult>(
    INVESTIGATION_QUEUE,
    processor,
    { connection },
  );
}
