import { BlockReason, QueueStatus, MAX_RETRIES, backoffSeconds, type QueueItem, type Resource } from "../../domain";
import type {
  ClockPort,
  DownloaderPort,
  DownloadResult,
  NotifierPort,
  ResourceArchivePort,
  ResourceCachePort,
  StagedFilePort,
  Logger,
} from "../ports";
import type { ErrorLogRepository, QueueRepository, ResourceRepository } from "../repositories";
import { errorMessage } from "../shared";
import { failureNotification } from "../shared/notification.util";

// Stage 1 of a job: resolve the resource, serve it from a cache/archive if we already have it,
// otherwise download it, archive it and stage the file for the delivery stage (deliver-job.use-case.ts).
export interface DownloadJobDeps {
  queue: QueueRepository;
  downloader: DownloaderPort;
  // Сторы, которые умеют не только хранить, но и раздать трек пользователю (сейчас —
  // telegram-канал). Единственный источник cache-hit и доставки.
  caches: ResourceCachePort[];
  // Архивы (например fs): сохраняют копию и могут отдать файл обратно (findFile) — дедуп без скачивания.
  archives: ResourceArchivePort[];
  // Stage 2 reads the resource back from here (its metadata isn't on the queue row).
  resources: ResourceRepository;
  notifier: NotifierPort;
  errorLog: ErrorLogRepository;
  // Files above this are rejected as BlockReason.TooLarge (the limit itself — Telegram Bot API —
  // is an infrastructure fact, so it is injected, not read from config here).
  maxFileSizeBytes: number;
  // Playlist fan-out spawns brand-new queue jobs (application-owned, generic) that still
  // need a telegram delivery target when they complete independently later. Registering
  // that target is a telegram-infra concern, so it's injected as an opaque callback —
  // application never touches telegram_reply_refs directly.
  registerPlaylistEntryOrigin: (childJobId: number, userId: number) => Promise<void>;
  stagedFile: StagedFilePort;
  clock: ClockPort;
}

export class DownloadJobUseCase {
  constructor(private readonly deps: DownloadJobDeps) {}

  async execute(job: QueueItem, log: Logger): Promise<void> {
    try {
      const finalized = await this.runJob(job, log);
      if (!finalized) {
        // a job that got here after failed attempts must not keep their error/block_reason
        await this.deps.queue.updateStatus(job.id, QueueStatus.Done, { error: null, blockReason: null });
        log.info(`job ${job.id} | done`);
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await this.recordError(job.id, job.url, error);

      // Off-by-one fix (plan decision #6): exhausted is checked on retries *already
      // spent*, so all three backoffs (30s/60s/120s) fire before the job is failed.
      const exhausted = job.retries >= MAX_RETRIES;

      log.error(`job ${job.id} | attempt ${job.retries + 1} | exhausted=${exhausted} | ${error.split("\n")[0]}`);

      if (exhausted) {
        await this.deps.queue.updateStatus(job.id, QueueStatus.Failed, { error });
        await this.deps.notifier.notifyText(
          job.id,
          failureNotification({ ok: false, error, retryable: false }, this.limitMb()),
        );
      } else {
        const delaySeconds = backoffSeconds(job.retries);
        const retryAt = this.deps.clock.nowSeconds() + delaySeconds;
        await this.deps.queue.updateStatus(job.id, QueueStatus.Pending, {
          retries: job.retries + 1,
          error,
          retryAfter: retryAt,
        });
        log.info(`job ${job.id} | requeued for retry in ${delaySeconds}s`);
      }
    }
  }

  // Returns true when the job's terminal status has already been written (permanent
  // failure) — in that case the caller must NOT also mark it 'done'.
  private async runJob(job: QueueItem, log: Logger): Promise<boolean> {
    let resourceId = job.resourceId;
    let url = job.url;

    if (!resourceId) {
      const info = await this.deps.downloader.getInfo(url);

      if ("entries" in info) {
        log.info(`job ${job.id} | playlist | ${info.entries.length} entries`);
        await this.handlePlaylist(job, info.entries, log);
        return false;
      }

      resourceId = info.resourceId;
      url = info.url;
      await this.deps.queue.setResourceId(job.id, resourceId);
    }

    if (await this.deliverExisting(job, resourceId, log)) return false;

    log.info(`job ${job.id} | downloading | ${url}`);
    const result = await this.deps.downloader.download(url);

    if (!result.ok) {
      // retryable -> hand it to the retry/backoff path in execute()'s catch (same as any
      // thrown error); otherwise it is terminal.
      if (result.retryable) throw new Error(result.error);
      await this.failJob(job, result, log);
      return true;
    }

    log.info(`job ${job.id} | downloaded | ${result.resource.title}`);

    const fileSize = await this.deps.stagedFile.size(result.filePath);
    if (fileSize > this.deps.maxFileSizeBytes) {
      const limitMb = Math.round(this.deps.maxFileSizeBytes / 1024 / 1024);
      await this.deps.stagedFile.remove(result.filePath);
      log.warn(`job ${job.id} | skipped — exceeds ${limitMb}MB | ${result.resource.title}`);
      await this.failJob(
        job,
        {
          ok: false,
          error: `"${result.resource.title}" exceeds the ${limitMb}MB upload limit`,
          resource: result.resource,
          blockReason: BlockReason.TooLarge,
          retryable: false,
        },
        log,
      );
      return true;
    }

    // The archive is a secondary copy, so it is saved right away and a failure only goes to
    // error_log. Delivering to the user is the next stage — the file is staged for it, so a
    // failing delivery is retried without downloading the resource again.
    for (const store of this.deps.archives) {
      try {
        log.info(`job ${job.id} | store=${store.name} | save start`);
        await store.save(result.resource, result.filePath, job.id);
        log.info(`job ${job.id} | store=${store.name} | save done`);
      } catch (err) {
        const message = `archive ${store.name} save failed: ${errorMessage(err)}`;
        log.warn(`job ${job.id} | ${message}`);
        await this.recordError(job.id, job.url, message);
      }
    }

    await this.deps.resources.save(result.resource);

    // Unique per job: a second job for the same resource downloads to the same yt-dlp path.
    const stagedPath = await this.deps.stagedFile.stage(result.filePath, job.id);
    try {
      await this.deps.queue.updateStatus(job.id, QueueStatus.Downloaded, {
        filePath: stagedPath,
        deliverRetries: 0,
        deliverRetryAfter: null,
        error: null,
        blockReason: null,
      });
    } catch (err) {
      await this.deps.stagedFile.remove(stagedPath);
      throw err;
    }
    log.info(`job ${job.id} | staged for delivery | ${stagedPath}`);

    return true;
  }

  // Только find — ничего не отправляет, просто отвечает "есть готовая к раздаче копия?".
  // Смотрит только caches (сейчас — telegram): они раздают сами. Сам deliver() вызывающий
  // код делает отдельным явным шагом — не спрятан внутри find.
  private async findDeliverable(resourceId: string): Promise<{ store: ResourceCachePort; resource: Resource } | null> {
    for (const store of this.deps.caches) {
      const resource = await store.find(resourceId);
      if (resource) return { store, resource };
    }
    return null;
  }

  // Ресурс уже есть у нас — отдать его пользователю без скачивания: сначала из cache
  // (deliver), затем из архива (файл с диска через NotifierPort). Файл архива не удаляем.
  private async deliverExisting(job: QueueItem, resourceId: string, log: Logger): Promise<boolean> {
    const hit = await this.findDeliverable(resourceId);
    if (hit) {
      log.info(`job ${job.id} | cache hit | resource_id=${resourceId}`);
      await hit.store.deliver(hit.resource, job.id);
      return true;
    }
    for (const archive of this.deps.archives) {
      const found = await archive.findFile(resourceId);
      if (!found) continue;
      log.info(`job ${job.id} | archive hit (${archive.name}) | resource_id=${resourceId}`);
      await this.deps.notifier.notify(job.id, { ok: true, resource: found.resource, filePath: found.filePath });
      return true;
    }
    return false;
  }

  private async handlePlaylist(job: QueueItem, entries: Resource[], log: Logger): Promise<void> {
    let cached = 0;
    let queued = 0;

    for (const entry of entries) {
      if (await this.deliverExisting(job, entry.resourceId, log)) {
        cached++;
        continue;
      }

      const existing = await this.deps.queue.findPendingByResourceId(entry.resourceId);
      if (!existing) {
        const childId = await this.deps.queue.enqueue({
          url: entry.url,
          userId: job.userId,
          resourceId: entry.resourceId,
        });
        await this.deps.registerPlaylistEntryOrigin(childId, job.userId);
        queued++;
      }
    }

    log.info(`job ${job.id} | playlist done | cached=${cached} queued=${queued}`);
    await this.deps.notifier.notifyPlaylistQueued(job.id, { queued, cached });
  }

  private async recordError(jobId: number, url: string, error: string): Promise<void> {
    await this.deps.errorLog.add(jobId, url, error);
  }

  // Terminal, non-retryable failure: record it, mark the job failed with its blockReason,
  // tell the user. The caller must not write another status afterwards.
  private async failJob(
    job: QueueItem,
    result: Extract<DownloadResult, { ok: false }>,
    log: Logger,
  ): Promise<void> {
    log.error(`job ${job.id} | permanent failure | blockReason=${result.blockReason ?? "-"} | ${result.error.split("\n")[0]}`);
    await this.recordError(job.id, job.url, result.error);
    await this.deps.queue.updateStatus(job.id, QueueStatus.Failed, {
      error: result.error,
      blockReason: result.blockReason ?? null,
      filePath: null,
    });
    await this.deps.notifier.notifyText(job.id, failureNotification(result, this.limitMb()));
  }

  private limitMb(): number {
    return Math.round(this.deps.maxFileSizeBytes / 1024 / 1024);
  }
}
