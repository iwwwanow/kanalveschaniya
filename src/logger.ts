import chalk from "chalk";

// Redaction lives in the logger on purpose (arch-rel-02): every argument of every log call goes
// through it, and the one module that owns logging also owns the secret registry — a separate
// module would be a second place that knows what must never reach stdout.
//
// Incident 2026-09-23: the bot token was printed verbatim into the container logs on Pi. Every Bot
// API call goes to https://api.telegram.org/bot<TOKEN>/<method>, and Bun's fetch attaches that whole
// URL to its network errors (`path` field) — Bun's default error printer dumps it, and telegraf's
// own redactToken only rewrites `error.message`, so the URL in `path` survived. Everything that
// reaches the logs (and error_log / queue.error) goes through redact() so a token can't ride along
// with an error object again.
//
// No imports on purpose: config.ts throws when BOT_TOKEN is unset, and this module has to stay
// usable from the application layer and from tests. The live token is handed over at boot with
// registerSecret().

// A Telegram token is <bot_id>:<~35 url-safe chars>. Matched with or without the bot/user prefix
// that the API path carries, so a token logged on its own is caught too.
const TOKEN_PATTERN = /\b(bot|user)?(\d{5,}):[A-Za-z0-9_-]{20,}/g;

const secrets = new Set<string>();

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Register an exact secret (the bot token) to be masked wherever it appears in a log line. */
export function registerSecret(secret: string): void {
  if (secret.length >= 8) secrets.add(secret);
}

export function redact(text: string): string {
  let out = text.replace(TOKEN_PATTERN, (_match, prefix: string | undefined, id: string) => `${prefix ?? ""}${id}:[REDACTED]`);
  for (const secret of secrets) {
    out = out.replace(new RegExp(escapeForRegExp(secret), "g"), "[REDACTED]");
  }
  return out;
}

/**
 * One-line description of a thrown value. Bun's fetch errors have no stack and an unhelpful
 * message ("Unable to connect. Is the computer able to access the url?"), so the `code`
 * (ECONNRESET, ConnectionRefused, …) is appended — it is what actually identifies the failure.
 * The URL-bearing `path` field is deliberately left out.
 */
export function describeError(value: unknown): string {
  if (!(value instanceof Error)) return redact(String(value));
  const code = (value as { code?: unknown }).code;
  const suffix = typeof code === "string" || typeof code === "number" ? ` (code=${code})` : "";
  return redact(`${value.name}: ${value.message}${suffix}`);
}

type Level = "info" | "warn" | "error" | "debug";

const LEVEL_TAG: Record<Level, string> = {
  info:  chalk.bgGreen.black("  INFO  "),
  warn:  chalk.bgYellow.black("  WARN  "),
  error: chalk.bgRed.white("  ERROR "),
  debug: chalk.bgGray.white("  DEBUG "),
};

const WORKER_COLORS = [
  chalk.cyan,
  chalk.magenta,
  chalk.yellow,
  chalk.blue,
  chalk.green,
];

function workerTag(id: number): string {
  const color = WORKER_COLORS[(id - 1) % WORKER_COLORS.length]!;
  return color.bold(`[worker #${id}]`);
}

function ts(): string {
  return chalk.dim(new Date().toISOString().replace("T", " ").slice(0, 19));
}

// Every argument passes through redact(): a thrown value may carry the bot token (Bun's fetch
// errors keep the full request URL in `path`), and nothing logged is worth leaking it — see the
// redaction block above.
function format(arg: unknown): string {
  return arg instanceof Error ? describeError(arg) : redact(String(arg));
}

function log(level: Level, tag: string, ...args: unknown[]) {
  const line = [ts(), LEVEL_TAG[level], tag, ...args.map(format)].join(" ");
  if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
}

const systemTag = chalk.white.bold("[system]");
const botTag = chalk.white.bold("[bot]");

export const logger = {
  info:  (...args: unknown[]) => log("info",  systemTag, ...args),
  warn:  (...args: unknown[]) => log("warn",  systemTag, ...args),
  error: (...args: unknown[]) => log("error", systemTag, ...args),
  debug: (...args: unknown[]) => log("debug", systemTag, ...args),

  bot: {
    info:  (...args: unknown[]) => log("info",  botTag, ...args),
    warn:  (...args: unknown[]) => log("warn",  botTag, ...args),
    error: (...args: unknown[]) => log("error", botTag, ...args),
  },

  worker(id: number) {
    const tag = workerTag(id);
    return {
      info:  (...args: unknown[]) => log("info",  tag, ...args),
      warn:  (...args: unknown[]) => log("warn",  tag, ...args),
      error: (...args: unknown[]) => log("error", tag, ...args),
      debug: (...args: unknown[]) => log("debug", tag, ...args),
    };
  },
};
