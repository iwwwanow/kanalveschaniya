// Context log of a worker: the job id / worker id already lives in the message, so the use case
// only needs three levels and never knows which logger implementation is behind them.
export interface WorkerLog {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}
