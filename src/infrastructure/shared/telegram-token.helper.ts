// A Telegram token is <bot_id>:<~35 url-safe chars>. Matched with or without the bot/user prefix
// that the API path carries, so a token logged on its own is caught too. Transport knowledge: the
// generic redactor (redact.helper.ts) knows nothing about Telegram, this helper registers the shape
// at boot.
export const TELEGRAM_TOKEN_PATTERN = /\b(bot|user)?(\d{5,}):[A-Za-z0-9_-]{20,}/g;

/** Keeps the bot id in the line — it is harmless and identifies which bot failed. */
export function telegramTokenReplacement(_match: string, prefix: string | undefined, id: string): string {
  return `${prefix ?? ""}${id}:[REDACTED]`;
}
