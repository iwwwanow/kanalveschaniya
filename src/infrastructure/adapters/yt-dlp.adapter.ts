import { mkdirSync } from "fs";
import { join } from "path";
import { BlockReason, type DownloadResult, type DownloaderPort, type Resource } from "../../application";

// The audio is encoded with `-x --audio-format mp3 --audio-quality 0`: LAME VBR V0,
// ≈245 kbit/s on average. That average is what makes a duration an estimate of the file size,
// so this knowledge belongs to the yt-dlp adapter, not to the application.
export const ESTIMATED_MP3_BYTES_PER_SECOND = Math.round(245_000 / 8);

// Longest audio (seconds) expected to fit the upload limit; `override` (MAX_TRACK_DURATION_SECONDS)
// replaces the estimate when the real content compresses better or worse than the average.
export function maxAudioDurationSeconds(maxFileSizeBytes: number, override?: number): number {
  return override ?? Math.floor(maxFileSizeBytes / ESTIMATED_MP3_BYTES_PER_SECOND);
}

export interface YtDlpAdapterConfig {
  ytDlpPath: string;
  tmpDir: string;
  proxy?: string;
  allowPlaylistDownloads: boolean;
  maxFileSizeBytes: number;
  maxTrackDurationSeconds?: number;
}

interface YtDlpMeta {
  id: string;
  title: string;
  webpage_url?: string;
  url?: string;
  duration?: number;
  vcodec?: string;
  entries?: YtDlpMeta[];
  _type?: string;
}

function isNotFound(error: string): boolean {
  return error.includes("HTTP Error 404");
}

function isGeoBlocked(error: string): boolean {
  return (
    error.includes("geo restriction") ||
    error.includes("not available in your country") ||
    error.includes("not available from your location")
  );
}

// Plan decision #7 (DRM fast-fail): pattern matches yt-dlp's stderr for content that is
// permanently undownloadable (e.g. SoundCloud Go+ tracks) — no retry can ever succeed.
function isDrmProtected(error: string): boolean {
  return error.includes("DRM protected");
}

function metaToResource(meta: YtDlpMeta): Resource {
  return {
    resourceId: meta.id,
    // Flat-playlist entries have `url`, not `webpage_url` — both handled here.
    url: meta.webpage_url ?? meta.url ?? "",
    title: meta.title,
    duration: meta.duration ?? 0,
  };
}

export class YtDlpAdapter implements DownloaderPort {
  constructor(private readonly config: YtDlpAdapterConfig) {
    // Side effect at construction, not at import: a module import must not create directories.
    mkdirSync(config.tmpDir, { recursive: true });
  }

  async getInfo(url: string): Promise<{ entries: Resource[] } | Resource> {
    const stdout = await this.runOrThrow(["--flat-playlist", "-J", url]);
    const raw: YtDlpMeta = JSON.parse(stdout);
    const isPlaylist = raw._type === "playlist" && Array.isArray(raw.entries);

    if (isPlaylist) {
      if (!this.config.allowPlaylistDownloads) {
        throw new Error(`playlist refused (ALLOW_PLAYLIST_DOWNLOADS=false) — ${raw.entries!.length} entries at ${url}`);
      }
      return { entries: raw.entries!.map(metaToResource) };
    }

    return metaToResource(raw);
  }

  async download(url: string): Promise<DownloadResult> {
    try {
      const infoStdout = await this.runOrThrow(["-J", "--no-playlist", url]);
      const meta: YtDlpMeta = JSON.parse(infoStdout);

      // `--no-playlist` only suppresses expansion when a URL refers to BOTH a single
      // item and a playlist (e.g. a YouTube video inside a playlist) — a pure-playlist
      // URL (e.g. a SoundCloud /sets/ album) is still expanded here regardless, and
      // this would silently download every entry in sequence. See incident 2026-08-26.
      //
      // Refused unconditionally, independent of ALLOW_PLAYLIST_DOWNLOADS: that flag only
      // governs whether getInfo() fans a playlist out into individual per-resource jobs.
      // download() always downloads exactly one resource and returns exactly one
      // DownloadResult — it has no way to represent N files from one call, so letting
      // a playlist object through here (as the old `&& !config.allowPlaylistDownloads`
      // guard did) meant every entry after the first silently overwrote the previous
      // one on disk (outputTemplate keyed on the aggregate's own id, not each entry's),
      // and the DB ended up caching the wrong resource's id/title/duration entirely.
      const isPlaylist = meta._type === "playlist" || Array.isArray(meta.entries);
      if (isPlaylist) {
        return {
          ok: false,
          error: `playlist URL reached download() unexpectedly (should be fanned out by getInfo()) — ${url}`,
          retryable: false,
        };
      }

      const isVideo = !!meta.vcodec && meta.vcodec !== "none";

      // Refuse before spending minutes on a download that the post-download size check would
      // reject anyway. Audio only — a video's size can't be estimated from its duration.
      const maxDuration = maxAudioDurationSeconds(this.config.maxFileSizeBytes, this.config.maxTrackDurationSeconds);
      if (!isVideo && meta.duration && meta.duration > maxDuration) {
        return {
          ok: false,
          error: `duration ${meta.duration}s exceeds the ${maxDuration}s that fits the ${this.config.maxFileSizeBytes}-byte upload limit`,
          blockReason: BlockReason.TooLong,
          retryable: false,
          resource: metaToResource(meta),
        };
      }
      const outputTemplate = join(this.config.tmpDir, `${meta.id}.%(ext)s`);

      if (isVideo) {
        await this.runOrThrow([
          "--no-playlist",
          "-f", "bestvideo+bestaudio",
          "--merge-output-format", "mp4",
          "-o", outputTemplate,
          url,
        ]);
      } else {
        await this.runOrThrow([
          "--no-playlist",
          "-f", "bestaudio",
          "-x",
          "--audio-format", "mp3",
          "--audio-quality", "0",
          "-o", outputTemplate,
          url,
        ]);
      }

      const ext = isVideo ? "mp4" : "mp3";
      const filePath = join(this.config.tmpDir, `${meta.id}.${ext}`);

      return { ok: true, resource: metaToResource(meta), filePath };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);

      if (isDrmProtected(error)) return { ok: false, error, blockReason: BlockReason.Drm, retryable: false };
      if (isGeoBlocked(error)) return { ok: false, error, blockReason: BlockReason.Geo, retryable: false };
      if (isNotFound(error)) return { ok: false, error, retryable: false };

      return { ok: false, error, retryable: true };
    }
  }

  private async runOrThrow(args: string[]): Promise<string> {
    const { stdout, stderr, exitCode } = await this.spawn(args);
    if (exitCode !== 0) {
      throw new Error(`yt-dlp failed (${exitCode}): ${stderr.slice(0, 500)}`);
    }
    return stdout;
  }

  private async spawn(args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const baseArgs = this.config.proxy ? ["--proxy", this.config.proxy] : [];
    const proc = Bun.spawn([this.config.ytDlpPath, ...baseArgs, ...args], { stdout: "pipe", stderr: "pipe" });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    return { stdout, stderr, exitCode };
  }
}
