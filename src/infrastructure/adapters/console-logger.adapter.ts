import chalk, { type ChalkInstance } from "chalk";
import type { Logger } from "../../application";
import { redact } from "../shared";

type Level = "info" | "warn" | "error" | "debug";

const LEVEL_TAG: Record<Level, string> = {
  info:  chalk.bgGreen.black("  INFO  "),
  warn:  chalk.bgYellow.black("  WARN  "),
  error: chalk.bgRed.white("  ERROR "),
  debug: chalk.bgGray.white("  DEBUG "),
};

const TAG_COLORS = [
  chalk.cyan,
  chalk.magenta,
  chalk.yellow,
  chalk.blue,
  chalk.green,
];

// Stable per tag: consecutive worker ids differ by one in the hash, so they land on different colors.
function tagColor(tag: string): ChalkInstance {
  let hash = 7;
  for (const char of tag) hash = (hash * 31 + char.charCodeAt(0)) % 1_000_003;
  return TAG_COLORS[hash % TAG_COLORS.length]!;
}

function ts(): string {
  return chalk.dim(new Date().toISOString().replace("T", " ").slice(0, 19));
}

/**
 * One-line description of a thrown value. Bun's fetch errors have no stack and an unhelpful message
 * ("Unable to connect. Is the computer able to access the url?"), so the `code` (ECONNRESET,
 * ConnectionRefused, …) is appended — it is what actually identifies the failure. The URL-bearing
 * `path` field is deliberately left out.
 */
export function describeError(value: unknown): string {
  if (!(value instanceof Error)) return redact(String(value));
  const code = (value as { code?: unknown }).code;
  const suffix = typeof code === "string" || typeof code === "number" ? ` (code=${code})` : "";
  return redact(`${value.name}: ${value.message}${suffix}`);
}

// Every argument passes through redact(): a thrown value may carry the bot token (Bun's fetch errors
// keep the full request URL in `path`), and nothing logged is worth leaking it.
function format(arg: unknown): string {
  return arg instanceof Error ? describeError(arg) : redact(String(arg));
}

// The one logger of the process. Writes one event per line, errors to stderr, everything else to
// stdout; every argument is redacted. Tags are added with child() — "bot", "worker #1".
export class ConsoleLoggerAdapter implements Logger {
  constructor(private readonly tag: string = "system") {}

  child(tag: string): Logger {
    return new ConsoleLoggerAdapter(tag);
  }

  info(...args: unknown[]): void {
    this.write("info", args);
  }

  warn(...args: unknown[]): void {
    this.write("warn", args);
  }

  error(...args: unknown[]): void {
    this.write("error", args);
  }

  debug(...args: unknown[]): void {
    this.write("debug", args);
  }

  private write(level: Level, args: unknown[]): void {
    const tag = this.tag === "system" ? chalk.white.bold(`[${this.tag}]`) : tagColor(this.tag).bold(`[${this.tag}]`);
    const line = [ts(), LEVEL_TAG[level], tag, ...args.map(format)].join(" ");
    if (level === "error") {
      console.error(line);
    } else {
      console.log(line);
    }
  }
}
