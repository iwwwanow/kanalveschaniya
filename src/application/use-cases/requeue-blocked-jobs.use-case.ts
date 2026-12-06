import { QueueStatus, type BlockReason } from "../../domain";
import type { QueueRepository } from "../repositories";

export interface RequeueBlockedJobsInput {
  reason: BlockReason;
  // Spreads retry_after across the requeued jobs (0, N, 2N, ... seconds) instead of
  // releasing them all as claimable at once.
  staggerSeconds: number;
}

export class RequeueBlockedJobsUseCase {
  constructor(private readonly queue: QueueRepository) {}

  async execute({ reason, staggerSeconds }: RequeueBlockedJobsInput): Promise<void> {
    await this.queue.requeueByBlockReason(reason, QueueStatus.Pending, staggerSeconds);
  }
}
