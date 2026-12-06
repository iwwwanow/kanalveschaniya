import { logger } from "../../logger";
import type {
  DeliverJobUseCase,
  DownloadJobUseCase,
  QueueItem,
  QueueRepository,
  WorkerLog,
} from "../../application";

export interface QueuePollerDeps {
  queue: QueueRepository;
  downloadJob: DownloadJobUseCase;
  deliverJob: DeliverJobUseCase;
  workerConcurrency: number;
  deliverConcurrency: number;
  workerIntervalMs: number;
}

type JobFn = (job: QueueItem, log: WorkerLog) => Promise<void>;

// Two independent pools over the same queue: downloaders claim `pending` jobs, deliverers claim
// `downloaded` ones (the file is already on disk), so delivery retries never wait for — or repeat —
// a download.
export function startQueuePollers(deps: QueuePollerDeps): void {
  let workerId = 0;
  const start = (count: number, claim: () => Promise<QueueItem | null>, run: JobFn) => {
    for (let i = 0; i < count; i++) runWorker(deps, ++workerId, claim, run);
  };

  start(deps.workerConcurrency, () => deps.queue.claim(), (job, log) => deps.downloadJob.execute(job, log));
  start(deps.deliverConcurrency, () => deps.queue.claimForDelivery(), (job, log) => deps.deliverJob.execute(job, log));
  logger.info(`${deps.workerConcurrency} download + ${deps.deliverConcurrency} delivery workers started`);
}

async function runWorker(deps: QueuePollerDeps, workerId: number, claim: () => Promise<QueueItem | null>, run: JobFn) {
  const log: WorkerLog = logger.worker(workerId);
  log.info("started");

  while (true) {
    try {
      await workerLoop(deps, claim, run, log);
    } catch (err) {
      log.error("unexpected crash, restarting in 5s:", err);
      await Bun.sleep(5_000);
    }
  }
}

async function workerLoop(
  deps: QueuePollerDeps,
  claim: () => Promise<QueueItem | null>,
  run: JobFn,
  log: WorkerLog,
) {
  while (true) {
    const job = await claim();

    if (!job) {
      await Bun.sleep(deps.workerIntervalMs);
      continue;
    }

    log.info(`job ${job.id} | ${job.url}`);
    // execute() never throws — the use case owns the job's full retry/failure lifecycle for its
    // stage (download-job.use-case.ts, deliver-job.use-case.ts). This loop only claims and
    // dispatches, no direct Telegraf calls.
    await run(job, log);
  }
}
