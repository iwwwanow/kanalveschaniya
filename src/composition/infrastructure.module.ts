import { mkdirSync } from "fs";
import type { Telegraf } from "telegraf";
import type { AppConfig } from "../config";
import type {
  ClockPort,
  DownloaderPort,
  ErrorLogRepository,
  Logger,
  NotifierPort,
  QueueRepository,
  ResourceArchivePort,
  ResourceCachePort,
  ResourceRepository,
  StagedFilePort,
  TelegramReplyRefsRepository,
  TelegramUsersRepository,
} from "../application";
import {
  ConsoleLoggerAdapter,
  FsCacheAdapter,
  SqliteErrorLogRepository,
  SqliteQueueRepository,
  SqliteResourceRepository,
  SqliteTelegramReplyRefsRepository,
  SqliteTelegramResourceRefsStore,
  SqliteTelegramUsersRepository,
  StagedFileAdapter,
  SystemClockAdapter,
  TelegramChannelCacheAdapter,
  TelegramNotifierAdapter,
  YtDlpAdapter,
  openAppDb,
  openTelegramDb,
  type TelegramResourceRefsStore,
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
  resourceRefs: TelegramResourceRefsStore;
  users: TelegramUsersRepository;
  logger: Logger;
  downloader: DownloaderPort;
  notifier: NotifierPort;
  caches: ResourceCachePort[];
  archives: ResourceArchivePort[];
  stagedFile: StagedFilePort;
  clock: ClockPort;
}

export function buildInfrastructure(config: AppConfig, bot: Telegraf): InfrastructureModule {
  mkdirSync(config.dataDir, { recursive: true });

  const logger = new ConsoleLoggerAdapter();

  const appDb = openAppDb(config.dataDir);
  const telegramDb = openTelegramDb(config.dataDir);

  const queue = new SqliteQueueRepository(appDb);
  const resources = new SqliteResourceRepository(appDb);
  const errorLog = new SqliteErrorLogRepository(appDb);
  const replyRefs = new SqliteTelegramReplyRefsRepository(telegramDb);
  const resourceRefs = new SqliteTelegramResourceRefsStore(telegramDb);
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
        logger,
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
    logger,
    downloader: new YtDlpAdapter(config),
    notifier,
    caches,
    archives,
    stagedFile: new StagedFileAdapter(),
    clock: new SystemClockAdapter(),
  };
}
