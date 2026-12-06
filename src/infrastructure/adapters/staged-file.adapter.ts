import { rename, stat, unlink } from "fs/promises";
import { basename, dirname, join } from "path";
import type { StagedFilePort } from "../../application";

// The staged artifact of a job lives in the same directory as the yt-dlp output; its name carries
// the job id so a second job for the same resource can't overwrite the first one's file.
export class StagedFileAdapter implements StagedFilePort {
  async size(filePath: string): Promise<number> {
    return (await stat(filePath)).size;
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      await stat(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async stage(filePath: string, jobId: number): Promise<string> {
    const stagedPath = join(dirname(filePath), `staged-${jobId}-${basename(filePath)}`);
    await rename(filePath, stagedPath);
    return stagedPath;
  }

  async remove(filePath: string): Promise<void> {
    await unlink(filePath).catch(() => {});
  }
}
