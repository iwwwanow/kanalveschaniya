// What a layer may do with the log: the job id / worker id already lives in the message, so the
// caller only needs the levels and a way to tag a subsystem. Where the line goes (stdout, a file, a
// collector) and how secrets are masked is the implementation's business — see
// infrastructure/adapters/console-logger.adapter.ts.
export interface Logger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  /** A logger tagged with a subsystem or a worker: "bot", "worker #1". */
  child(tag: string): Logger;
}
