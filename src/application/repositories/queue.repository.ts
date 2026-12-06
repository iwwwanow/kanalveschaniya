import type { BlockReason, QueueItem, QueueStatus } from "../../domain";

export interface QueueRepository {
  enqueue(item: Pick<QueueItem, "url" | "userId"> & Partial<Pick<QueueItem, "resourceId">>): Promise<number>;
  findPendingByUrl(url: string): Promise<QueueItem | null>;
  findPendingByResourceId(resourceId: string): Promise<QueueItem | null>;
  claim(): Promise<QueueItem | null>;
  // Next `downloaded` job whose delivery backoff has passed; marks it `delivering`.
  claimForDelivery(): Promise<QueueItem | null>;
  // Persist the id resolved via DownloaderPort.getInfo, so a retry skips that lookup.
  setResourceId(id: number, resourceId: string): Promise<void>;
  updateStatus(id: number, status: QueueStatus, patch?: Partial<QueueItem>): Promise<void>;
  // staggerSeconds spaces out retry_after across the matched rows (0, staggerSeconds,
  // 2*staggerSeconds, ...) instead of releasing them all as claimable at once — a
  // startup-time backlog recovery (e.g. all geo-blocked jobs once PROXY is set)
  // otherwise becomes an immediate burst of concurrent downloads right as the process
  // comes up cold. Default 0 keeps existing unstaggered behavior.
  requeueByBlockReason(reason: BlockReason, newStatus: QueueStatus, staggerSeconds?: number): Promise<void>;
  countByStatusForUser(userId: number): Promise<Record<string, number>>;
  // Jobs left in 'processing' by a run that died mid-download (OOM-kill, pod restart) —
  // never reached the in-process catch, so never got a chance to update their own status.
  // Startup-only, see application/use-cases/recover-stuck-jobs.use-case.ts.
  findStuckProcessing(): Promise<QueueItem[]>;
  // Same for delivery: left in `delivering` by a run that died mid-send.
  findStuckDelivering(): Promise<QueueItem[]>;
}
