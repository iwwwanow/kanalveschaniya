import type { BlockReason, Resource } from "../../domain";

export type DownloadResult =
  | { ok: true; resource: Resource; filePath: string }
  // retryable: true — transient, the queue retries with backoff; false — terminal (failed at once).
  // resource: set when the failure concerns a known resource (e.g. too_large), for the user-facing text.
  | { ok: false; error: string; blockReason?: BlockReason; retryable: boolean; resource?: Resource };

// Resolve a link and download it. External service (yt-dlp) — an outbound port.
export interface DownloaderPort {
  getInfo(url: string): Promise<{ entries: Resource[] } | Resource>;
  download(url: string): Promise<DownloadResult>;
}
