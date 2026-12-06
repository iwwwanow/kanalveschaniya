import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, writeFileSync } from "fs";
import { join } from "path";
import { BlockReason } from "../../application";
import { ESTIMATED_MP3_BYTES_PER_SECOND, YtDlpAdapter, maxAudioDurationSeconds } from "./yt-dlp.adapter";
import { tmpDir } from "../../../tests/harness";

// A fake `yt-dlp`: `-J` prints metadata with the duration from the `duration` file; any other call
// (the actual download) drops a marker file and fails. So the test sees whether a download started.
const bin = tmpDir("kv-bin-");
const marker = join(bin, "download-started");
const setDuration = (seconds: number) => writeFileSync(join(bin, "duration"), String(seconds));
writeFileSync(
  join(bin, "yt-dlp"),
  `#!/bin/sh
DURATION=$(cat "${bin}/duration")
case "$*" in
  *" -J "*|"-J "*) echo "{\\"id\\":\\"m1\\",\\"title\\":\\"Mix\\",\\"duration\\":$DURATION,\\"webpage_url\\":\\"http://x/m1\\"}" ;;
  *) touch "${marker}"; echo "boom" >&2; exit 1 ;;
esac
`,
);
chmodSync(join(bin, "yt-dlp"), 0o755);

const LIMIT = 50 * 1024 * 1024;

function adapter() {
  return new YtDlpAdapter({
    ytDlpPath: join(bin, "yt-dlp"),
    tmpDir: tmpDir("kv-ytdlp-tmp-"),
    allowPlaylistDownloads: false,
    maxFileSizeBytes: LIMIT,
  });
}

describe("yt-dlp adapter: duration filter", () => {
  test("an hour-long audio is refused before any download starts", async () => {
    setDuration(3600);
    const result = await adapter().download("http://x/m1");

    expect(result).toMatchObject({ ok: false, retryable: false, blockReason: BlockReason.TooLong });
    if (!result.ok) expect(result.resource).toMatchObject({ title: "Mix", duration: 3600 });
    expect(existsSync(marker)).toBe(false);
  });

  test("a short track goes on to the download", async () => {
    setDuration(180);
    const result = await adapter().download("http://x/m1");

    expect(existsSync(marker)).toBe(true); // the (fake) download was attempted
    expect(result).toMatchObject({ ok: false, retryable: true }); // ...and failed like a transient error
  });
});

describe("maxAudioDurationSeconds", () => {
  test("derives the longest audio that fits the limit (≈28 min for 50MB at mp3 quality 0)", () => {
    const max = maxAudioDurationSeconds(LIMIT);
    expect(max).toBe(Math.floor(LIMIT / ESTIMATED_MP3_BYTES_PER_SECOND));
    expect(max / 60).toBeGreaterThan(27);
    expect(max / 60).toBeLessThan(29);
  });

  test("an hour-long mix is over the derived limit, a 20-minute track is under it", () => {
    const max = maxAudioDurationSeconds(LIMIT);
    expect(60 * 60).toBeGreaterThan(max);
    expect(20 * 60).toBeLessThan(max);
  });

  test("the override replaces the estimate", () => {
    expect(maxAudioDurationSeconds(LIMIT, 3600)).toBe(3600);
  });
});
