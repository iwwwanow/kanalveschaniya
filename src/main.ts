import { BlockReason } from "./domain";
import { loadConfig } from "./config";
import { logger } from "./logger";
import { registerSecret } from "./redact";
import { composeApp } from "./composition";

const config = loadConfig(process.env);

// Before anything can log: the token must never reach stdout/stderr (see redact.ts).
registerSecret(config.botToken);

// Bun's native fetch ignores Node-style http.Agent (e.g. from https-proxy-agent);
// it routes through a proxy only via these env vars. Set before the first Telegram call.
if (config.proxy) {
  process.env.HTTPS_PROXY ??= config.proxy;
  process.env.HTTP_PROXY ??= config.proxy;
}

// Bun's default handlers print the raw thrown value, and its fetch errors carry the full request
// URL — bot token included — in `path`. Anything that escapes to the process level is logged
// through the redacting logger instead.
process.on("unhandledRejection", (reason) => {
  // Not fatal on purpose: the pollers and the bot runner each own their restart, so staying up
  // beats the crash loop of 2026-09-23. A process that is actually wedged is caught by /healthz.
  logger.error("unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  logger.error("uncaught exception, exiting:", err);
  process.exit(1);
});

const app = composeApp(config);

await app.application.recoverStuckJobs.execute(logger);

// With a PROXY configured, jobs that earlier failed as geo-blocked get another chance.
// Staggered by GEO_REQUEUE_STAGGER_SECONDS (backoffSeconds' own base interval) instead of
// releasing the whole geo-blocked backlog as claimable in one instant — a large backlog
// requeued all at once right at cold start is a plausible OOM amplifier alongside the
// upload double-buffering fixed earlier (see docs/diary/2026-09-06_oom-restart-storm-research.md).
const GEO_REQUEUE_STAGGER_SECONDS = 30;
if (config.proxy) {
  await app.application.requeueBlockedJobs.execute({
    reason: BlockReason.Geo,
    staggerSeconds: GEO_REQUEUE_STAGGER_SECONDS,
  });
  logger.info("requeued geo-blocked jobs for retry (proxy is set), staggered to avoid a cold-start burst");
}

app.presentation.startWorkers();
app.presentation.startHealthServer();

const botRunner = app.presentation.startBot();
logger.bot.info("started");

process.once("SIGINT", () => botRunner.stop("SIGINT"));
process.once("SIGTERM", () => botRunner.stop("SIGTERM"));
