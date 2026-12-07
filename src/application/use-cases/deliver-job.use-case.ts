import { MAX_RETRIES, QueueStatus, backoffSeconds, type QueueItem, type Resource } from "../../domain";
import type { ClockPort, NotifierPort, ResourceCachePort, StagedFilePort, Logger } from "../ports";
import type { ErrorLogRepository, QueueRepository, ResourceRepository } from "../repositories";
import { errorMessage } from "../shared";
import { failureNotification } from "../shared/notification.util";

// Stage 2 of a job: the file staged by the download stage (QueueItem.filePath) goes to the caches
// and to the user. It has its own retry budget (deliver_retries), so a failing delivery — Telegram,
// the proxy — never downloads the resource again.
export interface DeliverJobDeps {
  queue: QueueRepository;
  resources: ResourceRepository;
  caches: ResourceCachePort[];
  notifier: NotifierPort;
  errorLog: ErrorLogRepository;
  stagedFile: StagedFilePort;
  clock: ClockPort;
}

export class DeliverJobUseCase {
  constructor(private readonly deps: DeliverJobDeps) {}

  async execute(job: QueueItem, log: Logger): Promise<void> {
    const filePath = job.filePath;
    try {
      const resource = job.resourceId ? await this.deps.resources.findByResourceId(job.resourceId) : null;
      if (!filePath || !resource || !(await this.deps.stagedFile.exists(filePath))) {
        await this.requeueForDownload(job, log);
        return;
      }

      await this.deliver(job, resource, filePath, log);

      await this.deps.stagedFile.remove(filePath);
      await this.deps.queue.updateStatus(job.id, QueueStatus.Done, {
        error: null,
        blockReason: null,
        filePath: null,
      });
      log.info(`job ${job.id} | done`);
    } catch (err) {
      const error = errorMessage(err);
      await this.deps.errorLog.add(job.id, job.url, error);

      // Same rule as the download stage: exhausted is checked on attempts *already spent*.
      const exhausted = job.deliverRetries >= MAX_RETRIES;
      log.error(`job ${job.id} | delivery attempt ${job.deliverRetries + 1} | exhausted=${exhausted} | ${error.split("\n")[0]}`);

      if (exhausted) {
        if (filePath) await this.deps.stagedFile.remove(filePath);
        await this.deps.queue.updateStatus(job.id, QueueStatus.Failed, { error, filePath: null });
        await this.deps.notifier.notifyText(
          job.id,
          failureNotification({ ok: false, error, retryable: false }, 0),
        );
      } else {
        const delaySeconds = backoffSeconds(job.deliverRetries);
        await this.deps.queue.updateStatus(job.id, QueueStatus.Downloaded, {
          deliverRetries: job.deliverRetries + 1,
          deliverRetryAfter: this.deps.clock.nowSeconds() + delaySeconds,
          error,
        });
        log.info(`job ${job.id} | delivery retry in ${delaySeconds}s`);
      }
    }
  }

  // Throws with every backend's failure joined, after trying all of them.
  private async deliver(job: QueueItem, resource: Resource, filePath: string, log: Logger): Promise<void> {
    const errors: string[] = [];

    for (const store of this.deps.caches) {
      try {
        // a retry after a delivery that failed post-save must not upload the file again
        if (!(await store.find(resource.resourceId))) {
          log.info(`job ${job.id} | store=${store.name} | save start`);
          await store.save(resource, filePath, job.id);
          log.info(`job ${job.id} | store=${store.name} | save done`);
        }
      } catch (err) {
        errors.push(`${store.name} save: ${errorMessage(err)}`);
        continue; // deliver only what this store actually holds
      }
      try {
        log.info(`job ${job.id} | store=${store.name} | deliver start`);
        await store.deliver(resource, job.id);
        log.info(`job ${job.id} | store=${store.name} | deliver done`);
      } catch (err) {
        errors.push(`${store.name} deliver: ${errorMessage(err)}`);
      }
    }

    // Без caches (например только fs-архив) доставить некому — шлём файл напрямую через
    // NotifierPort. Если cache был, но упал, напрямую не шлём: ретрай доставит.
    if (this.deps.caches.length === 0) {
      try {
        log.info(`job ${job.id} | sending directly to user (no deliverable store)`);
        await this.deps.notifier.notify(job.id, { ok: true, resource, filePath });
      } catch (err) {
        errors.push(`notify: ${errorMessage(err)}`);
      }
    }

    if (errors.length > 0) throw new Error(errors.join("; "));
  }

  // The staged file is gone (a pod restart clears the temp dir) — back to the download stage,
  // which spends one of its attempts so a file that keeps vanishing can't loop forever.
  private async requeueForDownload(job: QueueItem, log: Logger): Promise<void> {
    const error = "the staged download is gone (temp dir cleared?) — downloading again";
    await this.deps.errorLog.add(job.id, job.url, error);
    if (job.retries >= MAX_RETRIES) {
      await this.deps.queue.updateStatus(job.id, QueueStatus.Failed, { error, filePath: null });
      await this.deps.notifier.notifyText(
        job.id,
        failureNotification({ ok: false, error, retryable: false }, 0),
      );
      log.error(`job ${job.id} | staged file lost, no download attempts left`);
      return;
    }
    await this.deps.queue.updateStatus(job.id, QueueStatus.Pending, {
      retries: job.retries + 1,
      retryAfter: this.deps.clock.nowSeconds() + backoffSeconds(job.retries),
      filePath: null,
      deliverRetries: 0,
      deliverRetryAfter: null,
      error,
    });
    log.warn(`job ${job.id} | ${error}`);
  }
}
