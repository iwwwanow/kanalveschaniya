import { describe, expect, test } from "bun:test";
import { join } from "path";
import { loadConfig } from "./config";

const REQUIRED = { BOT_TOKEN: "token", CHANNEL_ID: "-1001234567890" };

describe("loadConfig", () => {
  test("applies defaults for everything optional", () => {
    const config = loadConfig(REQUIRED);

    expect(config).toMatchObject({
      botToken: "token",
      channelId: "-1001234567890",
      proxy: undefined,
      ytDlpPath: "yt-dlp",
      tmpDir: "/tmp/ytdlp",
      contentDir: "./content",
      cacheToChannel: true,
      saveToContentDir: true,
      workerConcurrency: 3,
      deliverConcurrency: 1,
      healthPort: 3000,
      allowPlaylistDownloads: false,
    });
    expect(config.dataDir).toBe(join(import.meta.dir, "../data"));
  });

  test("coerces numbers and flags, empty optional strings count as unset", () => {
    const config = loadConfig({
      ...REQUIRED,
      PROXY: "",
      WORKER_CONCURRENCY: "5",
      HEALTH_PORT: "8080",
      CACHE_TO_CHANNEL: "false",
      ALLOW_PLAYLIST_DOWNLOADS: "true",
      DATA_DIR: "/var/data",
      MAX_TRACK_DURATION_SECONDS: "600",
    });

    expect(config.proxy).toBeUndefined();
    expect(config.workerConcurrency).toBe(5);
    expect(config.healthPort).toBe(8080);
    expect(config.cacheToChannel).toBe(false);
    expect(config.allowPlaylistDownloads).toBe(true);
    expect(config.dataDir).toBe("/var/data");
    expect(config.maxTrackDurationSeconds).toBe(600);
  });

  test("a missing or malformed value fails with the key in the message", () => {
    expect(() => loadConfig({ CHANNEL_ID: "-1" })).toThrow(/BOT_TOKEN/);
    expect(() => loadConfig({ ...REQUIRED, WORKER_CONCURRENCY: "three" })).toThrow(/WORKER_CONCURRENCY/);
    expect(() => loadConfig({ ...REQUIRED, HEALTH_PORT: "0" })).toThrow(/HEALTH_PORT/);
  });

  test("storing nowhere is refused", () => {
    expect(() => loadConfig({ ...REQUIRED, CACHE_TO_CHANNEL: "false", SAVE_TO_CONTENT_DIR: "false" })).toThrow(
      /CACHE_TO_CHANNEL or SAVE_TO_CONTENT_DIR/,
    );
  });
});
