import { join } from "path";
import { z } from "zod";

// The only place that reads process.env. Validated once at the entrypoint and passed around as a
// value (arch-rel-01): a missing or malformed value fails the boot, not a job an hour later.
const optionalString = z.preprocess((value) => (value === "" ? undefined : value), z.string().min(1).optional());

// `!== "false"` / `=== "true"` preserve the pre-refactor semantics: only the exact strings count,
// and an unset variable keeps its default.
const boolFromEnv = (defaultValue: "true" | "false") =>
  z.string().default(defaultValue).transform((value) => (defaultValue === "true" ? value !== "false" : value === "true"));

const envSchema = z.object({
  BOT_TOKEN: z.string().min(1),
  CHANNEL_ID: z.string().min(1),
  PROXY: optionalString,
  YT_DLP_PATH: z.string().min(1).default("yt-dlp"),
  TMP_DIR: z.string().min(1).default("/tmp/ytdlp"),
  CONTENT_DIR: z.string().min(1).default("./content"),
  DATA_DIR: z.string().min(1).optional(),
  CACHE_TO_CHANNEL: boolFromEnv("true"),
  SAVE_TO_CONTENT_DIR: boolFromEnv("true"),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(3),
  // Workers of the delivery stage (files already downloaded); 1 is plenty for one Telegram bot.
  DELIVER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  HEALTH_PORT: z.coerce.number().int().positive().default(3000),
  // Audio longer than this is refused before downloading. Unset = derived from maxFileSizeBytes
  // (see infrastructure/adapters/yt-dlp.adapter.ts, ≈28 min for 50MB).
  MAX_TRACK_DURATION_SECONDS: z.coerce.number().int().positive().optional(),
  // Incident 2026-08-26: a pasted playlist link fanned out into 1800+ queued jobs and
  // starved the Pi. Playlists refused by default; set ALLOW_PLAYLIST_DOWNLOADS=true to
  // re-enable once the hardware can take it.
  ALLOW_PLAYLIST_DOWNLOADS: boolFromEnv("false"),
});

export interface AppConfig {
  botToken: string;
  channelId: string;
  proxy?: string;
  ytDlpPath: string;
  tmpDir: string;
  contentDir: string;
  dataDir: string;
  cacheToChannel: boolean;
  saveToContentDir: boolean;
  workerConcurrency: number;
  deliverConcurrency: number;
  workerIntervalMs: number;
  healthPort: number;
  maxFileSizeBytes: number;
  maxTrackDurationSeconds?: number;
  allowPlaylistDownloads: boolean;
}

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50MB Telegram limit
const WORKER_INTERVAL_MS = 5_000;

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // One readable line instead of zod's multi-line object dump: the boot log shows what to fix.
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`).join("; ");
    throw new Error(`invalid config: ${issues}`);
  }
  const values = parsed.data;

  const config: AppConfig = {
    botToken: values.BOT_TOKEN,
    channelId: values.CHANNEL_ID,
    proxy: values.PROXY,
    ytDlpPath: values.YT_DLP_PATH,
    tmpDir: values.TMP_DIR,
    contentDir: values.CONTENT_DIR,
    dataDir: values.DATA_DIR ?? join(import.meta.dir, "../data"),
    cacheToChannel: values.CACHE_TO_CHANNEL,
    saveToContentDir: values.SAVE_TO_CONTENT_DIR,
    workerConcurrency: values.WORKER_CONCURRENCY,
    deliverConcurrency: values.DELIVER_CONCURRENCY,
    workerIntervalMs: WORKER_INTERVAL_MS,
    healthPort: values.HEALTH_PORT,
    maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
    maxTrackDurationSeconds: values.MAX_TRACK_DURATION_SECONDS,
    allowPlaylistDownloads: values.ALLOW_PLAYLIST_DOWNLOADS,
  };

  if (!config.cacheToChannel && !config.saveToContentDir) {
    throw new Error("At least one of CACHE_TO_CHANNEL or SAVE_TO_CONTENT_DIR must be true — media has to be stored somewhere");
  }

  return config;
}
