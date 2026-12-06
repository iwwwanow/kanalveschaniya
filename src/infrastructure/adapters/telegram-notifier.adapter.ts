import type { Telegraf } from "telegraf";
import { basename } from "path";
import { BlockReason, type DownloadResult, type NotifierPort } from "../../application";
import type { TelegramReplyRefsRepository } from "../repositories";
import { sendMedia } from "./telegram-client/send-media";
import { t, type TextKey } from "../localization/t";

export interface TelegramNotifierAdapterConfig {
  bot: Telegraf;
  botToken: string;
  replyRefs: TelegramReplyRefsRepository;
  // Upload limit shown in the too_large text.
  maxFileSizeBytes: number;
}

type FailureResult = Extract<DownloadResult, { ok: false }>;

// Exhaustive over BlockReason — adding a reason without a text key fails typecheck.
const BLOCK_REASON_TEXT: Record<BlockReason, TextKey> = {
  [BlockReason.Geo]: "failure.geo",
  [BlockReason.Drm]: "failure.drm",
  [BlockReason.TooLarge]: "failure.too_large",
  [BlockReason.TooLong]: "failure.too_long",
  [BlockReason.CrashedRepeatedly]: "failure.crashed_repeatedly",
};

export class TelegramNotifierAdapter implements NotifierPort {
  constructor(private readonly config: TelegramNotifierAdapterConfig) {}

  async notify(jobId: number, result: DownloadResult): Promise<void> {
    const ref = await this.config.replyRefs.get(jobId);
    if (!ref) return;

    const extra = ref.messageId != null ? { reply_parameters: { message_id: ref.messageId } } : undefined;

    if (result.ok) {
      // Only called when caching is disabled (CACHE_TO_CHANNEL=false) — when caching is
      // enabled, ResourceCachePort.deliver() already handled delivery (plan decision #5).
      const isVideo = result.filePath.endsWith(".mp4");
      await sendMedia(this.config.botToken, {
        chatId: ref.chatId,
        filePath: result.filePath,
        filename: basename(result.filePath),
        isVideo,
        caption: result.resource.title,
        duration: result.resource.duration || undefined,
        title: result.resource.title,
      });
      return;
    }

    await this.config.bot.telegram.sendMessage(ref.chatId, this.formatFailureMessage(result), extra);
  }

  async notifyPlaylistQueued(jobId: number, summary: { queued: number; cached: number }): Promise<void> {
    const ref = await this.config.replyRefs.get(jobId);
    if (!ref) return;

    const extra = ref.messageId != null ? { reply_parameters: { message_id: ref.messageId } } : undefined;
    await this.config.bot.telegram.sendMessage(
      ref.chatId,
      t("playlist.queued", { queued: summary.queued, cached: summary.cached }),
      extra,
    );
  }

  private formatFailureMessage(result: FailureResult): string {
    if (result.blockReason) {
      return t(BLOCK_REASON_TEXT[result.blockReason], {
        title: result.resource?.title ?? "",
        duration_min: Math.round((result.resource?.duration ?? 0) / 60),
        limit_mb: Math.round(this.config.maxFileSizeBytes / 1024 / 1024),
      });
    }
    if (result.error.includes("HTTP Error 404")) return t("failure.not_found");
    return t("failure.generic");
  }
}
