import type { BlockReason } from "./block-reason";

// A job goes through two stages, each with its own in-flight state and retry budget:
//   download: pending -> processing -> downloaded   (the file is staged on disk)
//   deliver:  downloaded -> delivering -> done      (stores + sending to the user)
// so a failing delivery is retried without downloading the resource again.
export enum QueueStatus {
  Pending = "pending",
  Processing = "processing", // download in flight
  Downloaded = "downloaded", // file staged (QueueItem.filePath), waiting for delivery
  Delivering = "delivering", // delivery in flight
  Done = "done",
  Failed = "failed",
}

// Shared with the crash-recovery path (application/use-cases/recover-stuck-jobs.use-case.ts) so a
// process crash mid-download counts as an attempt the same way an in-process failure does —
// otherwise a resource whose download crashes the whole process retries forever.
export const MAX_RETRIES = 3;

export function backoffSeconds(retries: number): number {
  return 30 * Math.pow(2, retries);
}

export interface QueueItem {
  id: number;
  url: string;
  resourceId: string | null; // null until a playlist/single URL is resolved via DownloaderPort.getInfo
  userId: number;
  status: QueueStatus;
  error: string | null;
  blockReason: BlockReason | null;
  retries: number; // generic queue bookkeeping, needed by application's backoff logic
  retryAfter: number | null; // unix timestamp; job not claimable before this time
  filePath: string | null; // staged download, set while the job is downloaded/delivering
  deliverRetries: number; // the delivery stage's own attempt counter
  deliverRetryAfter: number | null; // unix timestamp; delivery not claimable before this time
  createdAt: number;
}
