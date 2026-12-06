import type { Telegraf } from "telegraf";
import type { AppConfig } from "../config";
import { startQueuePollers } from "../infrastructure";
import { setupBot, startBot, startHealthServer, type BotRunner } from "../presentation";
import type { ApplicationModule } from "./application.module";
import type { InfrastructureModule } from "./infrastructure.module";

// The presentation module: the incoming Telegram adapter and the process-level entry points
// (worker pools, health server, bot polling). The entrypoint only starts them (arch-bnd-05).
export interface PresentationModule {
  startWorkers(): void;
  startHealthServer(): void;
  startBot(): BotRunner;
}

export function buildPresentation(
  infra: InfrastructureModule,
  application: ApplicationModule,
  config: AppConfig,
  bot: Telegraf,
): PresentationModule {
  setupBot(bot, {
    bot,
    channelId: config.channelId,
    enqueueDownload: application.enqueueDownload,
    replyRefs: infra.replyRefs,
    getUserQueueStatus: application.getUserQueueStatus,
    users: infra.users,
    logger: infra.logger.child("bot"),
  });

  return {
    startWorkers: () =>
      startQueuePollers({
        queue: infra.queue,
        downloadJob: application.downloadJob,
        deliverJob: application.deliverJob,
        workerConcurrency: config.workerConcurrency,
        deliverConcurrency: config.deliverConcurrency,
        workerIntervalMs: config.workerIntervalMs,
        logger: infra.logger,
      }),
    startHealthServer: () => startHealthServer(config.healthPort, infra.logger),
    startBot: () => startBot(bot, infra.logger.child("bot")),
  };
}
