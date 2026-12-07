import type { Notification } from "../shared/notification.util";
import type { DownloadResult } from "./downloader.port";

export interface PlaylistQueuedSummary {
  queued: number;
  cached: number;
}

// Tell the requester how the job ended: the file itself or a text message. Text is a key plus
// params, not a string — the catalog lives in infrastructure/localization.
export interface NotifierPort {
  notify(jobId: number, result: Extract<DownloadResult, { ok: true }>): Promise<void>;
  notifyText(jobId: number, message: Notification): Promise<void>;
  // Playlist fan-out has no single Resource/DownloadResult to report, so it gets its own summary.
  notifyPlaylistQueued(jobId: number, summary: PlaylistQueuedSummary): Promise<void>;
}
