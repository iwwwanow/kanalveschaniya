import { redact } from "../../logger";

// Redacted: this string is persisted (error_log, queue.error) and can end up in a reply to the
// user, so a token that leaked into an error message must not survive here either.
export function errorMessage(err: unknown): string {
  return redact(err instanceof Error ? err.message : String(err));
}
