import type { DownloadResult } from "./downloader.port";

export interface PlaylistQueuedSummary {
  queued: number;
  cached: number;
}

// Tell the requester how the job ended: the file itself, a failure text, or a playlist summary.
export interface NotifierPort {
  notify(jobId: number, result: DownloadResult): Promise<void>;
  // Playlist fan-out has no single Resource/DownloadResult to report, so it gets its own summary.
  notifyPlaylistQueued(jobId: number, summary: PlaylistQueuedSummary): Promise<void>;
}
