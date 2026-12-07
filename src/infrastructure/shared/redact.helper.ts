// Redaction happens where text is written, not where it is produced: the console logger masks every
// line it prints, the sqlite repositories mask the error text they persist (queue.error,
// error_log.error). application never imports this module and knows nothing about secrets.
//
// Incident 2026-09-23: the bot token was printed verbatim into the container logs on Pi. Every Bot
// API call goes to https://api.telegram.org/bot<TOKEN>/<method>, and Bun's fetch attaches that whole
// URL to its network errors (`path` field) — Bun's default error printer dumps it, and telegraf's
// own redactToken only rewrites `error.message`, so the URL in `path` survived.
//
// Two kinds of rules, both registered at boot before the first line is written:
// - exact secrets (the bot token) — masked wherever they appear;
// - patterns of secret shapes (a Telegram token) — transport knowledge, registered by the transport
//   helper (telegram-token.helper.ts), never by this generic module.

const secrets = new Set<string>();

type Replacement = string | ((match: string, ...groups: string[]) => string);

const patterns: Array<{ pattern: RegExp; replacement: Replacement }> = [];

/** Register an exact secret (the bot token) to be masked wherever it appears. */
export function registerSecret(secret: string): void {
  if (secret.length >= 8) secrets.add(secret);
}

/** Register a shape of secret; `replacement` may keep a harmless prefix for debugging. */
export function registerPattern(pattern: RegExp, replacement: Replacement = "[REDACTED]"): void {
  patterns.push({ pattern, replacement });
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redact(text: string): string {
  let out = text;
  for (const { pattern, replacement } of patterns) {
    out = typeof replacement === "string" ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  for (const secret of secrets) {
    out = out.replace(new RegExp(escapeForRegExp(secret), "g"), "[REDACTED]");
  }
  return out;
}
