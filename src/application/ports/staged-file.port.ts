// The downloaded file of the download stage, staged for the delivery stage. Application never
// touches fs/path/Bun.file directly (arch-uc-07): it asks this port to check, measure, move aside
// and clean up the artifact, and the adapter owns the actual filesystem/path layout.
export interface StagedFilePort {
  // Size in bytes; throws when the file is gone.
  size(filePath: string): Promise<number>;
  exists(filePath: string): Promise<boolean>;
  // Moves the downloaded file aside so a second job for the same resource can't overwrite it
  // (yt-dlp names its output by resource id). Returns the staged path. Throws on failure.
  stage(filePath: string, jobId: number): Promise<string>;
  // Best-effort cleanup: never throws, a missing file is not an error.
  remove(filePath: string): Promise<void>;
}
