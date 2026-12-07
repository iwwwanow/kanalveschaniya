import type { Telegraf } from "telegraf";
import { basename } from "path";
import type {
  DownloadResult,
  Notification,
  NotifierPort,
  TelegramReplyRefsRepository,
} from "../../application";
import { t } from "../localization";
import { sendMedia } from "../shared";

export interface TelegramNotifierAdapterConfig {
  bot: Telegraf;
  botToken: string;
  replyRefs: TelegramReplyRefsRepository;
}

export class TelegramNotifierAdapter implements NotifierPort {
  constructor(private readonly config: TelegramNotifierAdapterConfig) {}

  async notify(jobId: number, result: Extract<DownloadResult, { ok: true }>): Promise<void> {
    const ref = await this.config.replyRefs.get(jobId);
    if (!ref) return;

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
  }

  async notifyText(jobId: number, message: Notification): Promise<void> {
    const ref = await this.config.replyRefs.get(jobId);
    if (!ref) return;

    const extra = ref.messageId != null ? { reply_parameters: { message_id: ref.messageId } } : undefined;
    await this.config.bot.telegram.sendMessage(ref.chatId, t(message.key, message.params), extra);
  }

  async notifyPlaylistQueued(jobId: number, summary: { queued: number; cached: number }): Promise<void> {
    await this.notifyText(jobId, {
      key: "playlist.queued",
      params: { queued: summary.queued, cached: summary.cached },
    });
  }
}
