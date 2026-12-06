import { mkdirSync } from "fs";
import type { Telegraf } from "telegraf";
import type { AppConfig } from "../config";
import type {
  ClockPort,
  DownloaderPort,
  ErrorLogRepository,
  NotifierPort,
  QueueRepository,
  ResourceArchivePort,
  ResourceCachePort,
  ResourceRepository,
  StagedFilePort,
} from "../application";
import {
  FsCacheAdapter,
  SqliteErrorLogRepository,
  SqliteQueueRepository,
  SqliteResourceRepository,
  SqliteTelegramReplyRefsRepository,
  SqliteTelegramResourceRefsRepository,
  SqliteTelegramUsersRepository,
  StagedFileAdapter,
  SystemClockAdapter,
  TelegramChannelCacheAdapter,
  TelegramNotifierAdapter,
  YtDlpAdapter,
  openAppDb,
  openTelegramDb,
  type TelegramReplyRefsRepository,
  type TelegramResourceRefsRepository,
  type TelegramUsersRepository,
} from "../infrastructure";

// The infrastructure module: every concrete adapter and repository. Nothing outside composition/
// constructs these — the rest of the app sees the ports (arch-bnd-05). The Telegraf instance is
// created by the composition root and arrives here because the outgoing Telegram adapters share it
// with the incoming bot.
export interface InfrastructureModule {
  queue: QueueRepository;
  resources: ResourceRepository;
  errorLog: ErrorLogRepository;
  replyRefs: TelegramReplyRefsRepository;
  resourceRefs: TelegramResourceRefsRepository;
  users: TelegramUsersRepository;
  downloader: DownloaderPort;
  notifier: NotifierPort;
  caches: ResourceCachePort[];
  archives: ResourceArchivePort[];
  stagedFile: StagedFilePort;
  clock: ClockPort;
}

export function buildInfrastructure(config: AppConfig, bot: Telegraf): InfrastructureModule {
  mkdirSync(config.dataDir, { recursive: true });

  const appDb = openAppDb(config.dataDir);
  const telegramDb = openTelegramDb(config.dataDir);

  const queue = new SqliteQueueRepository(appDb);
  const resources = new SqliteResourceRepository(appDb);
  const errorLog = new SqliteErrorLogRepository(appDb);
  const replyRefs = new SqliteTelegramReplyRefsRepository(telegramDb);
  const resourceRefs = new SqliteTelegramResourceRefsRepository(telegramDb);
  const users = new SqliteTelegramUsersRepository(telegramDb);

  const notifier = new TelegramNotifierAdapter({
    bot,
    botToken: config.botToken,
    replyRefs,
    maxFileSizeBytes: config.maxFileSizeBytes,
  });

  const caches: ResourceCachePort[] = [];
  const archives: ResourceArchivePort[] = [];
  if (config.cacheToChannel) {
    caches.push(
      new TelegramChannelCacheAdapter({
        bot,
        botToken: config.botToken,
        channelId: config.channelId,
        resource: resources,
        resourceRefs,
        replyRefs,
      }),
    );
  }
  if (config.saveToContentDir) {
    archives.push(new FsCacheAdapter({ contentDir: config.contentDir, resource: resources }));
  }

  return {
    queue,
    resources,
    errorLog,
    replyRefs,
    resourceRefs,
    users,
    downloader: new YtDlpAdapter(config),
    notifier,
    caches,
    archives,
    stagedFile: new StagedFileAdapter(),
    clock: new SystemClockAdapter(),
  };
}
