// One-line message for the storage and the log. Redaction is not done here: the repositories mask
// the text they persist and the logger masks the lines it writes, so application never knows about
// secrets (see infrastructure/adapters/shared/redact.helper.ts).
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
