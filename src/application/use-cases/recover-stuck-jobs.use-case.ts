import { BlockReason, MAX_RETRIES, QueueStatus, backoffSeconds, type QueueItem } from "../../domain";
import type { ClockPort, NotifierPort, StagedFilePort, Logger } from "../ports";
import type { QueueRepository } from "../repositories";
import { failureNotification } from "../shared/notification.util";

export interface RecoverStuckJobsDeps {
  queue: QueueRepository;
  notifier: NotifierPort;
  stagedFile: StagedFilePort;
  clock: ClockPort;
}

// Startup-only. A job stuck in 'processing' (download) or 'delivering' means the whole process
// died mid-way (OOM-kill, pod restart from a stuck liveness probe) — the in-process catch in
// download-job.use-case.ts / deliver-job.use-case.ts never ran, so the stage's attempt counter was
// never incremented and the normal exhaustion check never fired. Without this, a resource whose own
// download or delivery crashes the process retries forever: crash -> reset -> claimed again ->
// crashes again, no cap. Counting the crash itself as an attempt closes that loop.
export class RecoverStuckJobsUseCase {
  constructor(private readonly deps: RecoverStuckJobsDeps) {}

  async execute(log: Logger): Promise<void> {
    for (const job of await this.deps.queue.findStuckProcessing()) {
      const retries = job.retries + 1;
      if (retries >= MAX_RETRIES) {
        await this.giveUp(job, retries, { retries }, log);
      } else {
        const retryAfter = this.deps.clock.nowSeconds() + backoffSeconds(retries);
        await this.deps.queue.updateStatus(job.id, QueueStatus.Pending, { retries, retryAfter });
        log.warn(`job ${job.id} | recovered from crash | download attempt ${retries + 1} in ${backoffSeconds(retries)}s`);
      }
    }

    // The file is already downloaded and staged: only the delivery is retried.
    for (const job of await this.deps.queue.findStuckDelivering()) {
      const deliverRetries = job.deliverRetries + 1;
      if (deliverRetries >= MAX_RETRIES) {
        await this.giveUp(job, deliverRetries, { deliverRetries }, log);
      } else {
        const deliverRetryAfter = this.deps.clock.nowSeconds() + backoffSeconds(deliverRetries);
        await this.deps.queue.updateStatus(job.id, QueueStatus.Downloaded, { deliverRetries, deliverRetryAfter });
        log.warn(`job ${job.id} | recovered from crash | delivery attempt ${deliverRetries + 1} in ${backoffSeconds(deliverRetries)}s`);
      }
    }
  }

  private async giveUp(job: QueueItem, attempts: number, counters: Partial<QueueItem>, log: Logger): Promise<void> {
    const error = `the process crashed while handling this job ${attempts} time(s) — giving up`;
    await this.deps.queue.updateStatus(job.id, QueueStatus.Failed, {
      ...counters,
      error,
      blockReason: BlockReason.CrashedRepeatedly,
      filePath: null,
    });
    await this.deps.notifier.notifyText(
      job.id,
      failureNotification(
        {
          ok: false,
          error,
          retryable: false,
          blockReason: BlockReason.CrashedRepeatedly,
        },
        0,
      ),
    );
    if (job.filePath) await this.deps.stagedFile.remove(job.filePath);
    log.error(`job ${job.id} | crashed_repeatedly | exhausted after ${attempts} crash(es)`);
  }
}
