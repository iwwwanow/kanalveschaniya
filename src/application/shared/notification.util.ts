import { BlockReason } from "../../domain";
import type { DownloadResult } from "../ports/downloader.port";

// The message contract: keys and their placeholders live in application, the texts themselves
// live in infrastructure/localization. This keeps application free of user-facing copy while
// making the set of keys type-safe and exhaustive.
export const TEXT_PARAMS = {
  "start": [],
  "queue.empty": [],
  "queue.line": ["status", "count"],
  "channel.admin_only": [],
  "channel.listening_on": [],
  "channel.listening_off": [],
  "channel.history_not_implemented": [],
  "message.no_url": [],
  "message.queued": [],
  "message.duplicate": [],
  "message.queued_many": ["queued"],
  "message.queued_many_with_duplicates": ["queued", "duplicates"],
  "playlist.queued": ["queued", "cached"],
  "failure.geo": [],
  "failure.drm": [],
  "failure.too_large": ["title", "limit_mb"],
  "failure.too_long": ["title", "duration_min", "limit_mb"],
  "failure.crashed_repeatedly": [],
  "failure.not_found": [],
  "failure.generic": [],
} as const satisfies Record<string, readonly string[]>;

export type TextKey = keyof typeof TEXT_PARAMS;

export interface Notification {
  key: TextKey;
  params?: Record<string, string | number>;
}

// Exhaustive over BlockReason — adding a reason without a text key fails typecheck.
const BLOCK_REASON_TEXT: Record<BlockReason, TextKey> = {
  [BlockReason.Geo]: "failure.geo",
  [BlockReason.Drm]: "failure.drm",
  [BlockReason.TooLarge]: "failure.too_large",
  [BlockReason.TooLong]: "failure.too_long",
  [BlockReason.CrashedRepeatedly]: "failure.crashed_repeatedly",
};

/** The user-facing message for a terminal download failure. */
export function failureNotification(
  result: Extract<DownloadResult, { ok: false }>,
  limitMb: number,
): Notification {
  if (result.blockReason) {
    return {
      key: BLOCK_REASON_TEXT[result.blockReason],
      params: {
        title: result.resource?.title ?? "",
        duration_min: Math.round((result.resource?.duration ?? 0) / 60),
        limit_mb: limitMb,
      },
    };
  }
  if (result.error.includes("HTTP Error 404")) return { key: "failure.not_found" };
  return { key: "failure.generic" };
}
