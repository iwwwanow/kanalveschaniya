import type { Telegraf } from "telegraf";
import { basename } from "path";
import type { Resource, ResourceCachePort, ResourceRepository } from "../../application";
import { logger } from "../../logger";
import type { TelegramReplyRefsRepository, TelegramResourceRefsRepository } from "../repositories";
import { sendMedia as defaultSendMedia } from "./telegram-client/send-media";

export interface TelegramChannelCacheAdapterConfig {
  bot: Telegraf;
  botToken: string;
  channelId: string;
  resource: ResourceRepository;
  resourceRefs: TelegramResourceRefsRepository;
  replyRefs: TelegramReplyRefsRepository;
  // Injectable for tests; the real upload by default.
  sendMedia?: typeof defaultSendMedia;
}

export class TelegramChannelCacheAdapter implements ResourceCachePort {
  readonly name = "channel";
  private readonly sendMedia: typeof defaultSendMedia;

  constructor(private readonly config: TelegramChannelCacheAdapterConfig) {
    this.sendMedia = config.sendMedia ?? defaultSendMedia;
  }

  async find(resourceId: string): Promise<Resource | null> {
    // Backend-proof first: resource — общая метаданных-таблица, её может писать и
    // другой ResourceStorePort (например fs). Наличие строки там ничего не говорит о
    // том, есть ли трек именно в этом канале — без этой проверки deliver() ниже
    // упал бы на треке, закэшированном только в другом сторе.
    const ref = await this.config.resourceRefs.get(resourceId);
    if (!ref) return null;
    return this.config.resource.findByResourceId(resourceId);
  }

  async save(resource: Resource, filePath: string, jobId: number): Promise<void> {
    // isVideo is derived from the file extension rather than stored on the domain
    // Resource — nothing in domain/application needs to know audio vs video, only the
    // upload step does.
    const isVideo = filePath.endsWith(".mp4");

    const { messageId } = await this.sendMedia(this.config.botToken, {
      chatId: this.config.channelId,
      filePath,
      filename: basename(filePath),
      isVideo,
      caption: resource.title,
      duration: resource.duration || undefined,
      title: resource.title,
    });

    await this.config.resource.save(resource);
    await this.config.resourceRefs.save(resource.resourceId, messageId);

    await this.forwardOriginalMessage(jobId);
  }

  async deliver(resource: Resource, jobId: number): Promise<void> {
    const ref = await this.config.resourceRefs.get(resource.resourceId);
    if (!ref) {
      throw new Error(`No channel ref for resource ${resource.resourceId}`);
    }

    const target = await this.config.replyRefs.get(jobId);
    if (!target) {
      throw new Error(`No reply target for job ${jobId}`);
    }

    await this.config.bot.telegram.forwardMessage(target.chatId, this.config.channelId, ref.channelMessageId);
  }

  // The channel keeps the context of a track: the user's original message goes in right after
  // the file. Best-effort — a failed forward must not fail (and so retry) the job.
  private async forwardOriginalMessage(jobId: number): Promise<void> {
    try {
      const ref = await this.config.replyRefs.get(jobId);
      // no message: playlist entries; same chat: a post that already lives in the channel
      if (!ref || ref.messageId == null || String(ref.chatId) === this.config.channelId) return;
      await this.config.bot.telegram.forwardMessage(this.config.channelId, ref.chatId, ref.messageId);
    } catch (err) {
      logger.warn(`job ${jobId} | forwarding the original message to the channel failed:`, err);
    }
  }
}
