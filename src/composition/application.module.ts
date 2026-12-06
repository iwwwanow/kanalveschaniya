import type { AppConfig } from "../config";
import {
  DeliverJobUseCase,
  DownloadJobUseCase,
  EnqueueDownloadUseCase,
  GetUserQueueStatusUseCase,
  RecoverStuckJobsUseCase,
  RequeueBlockedJobsUseCase,
} from "../application";
import type { InfrastructureModule } from "./infrastructure.module";

// The application module: the use cases over the infrastructure the app got. Wiring only, no
// decisions — config values that belong to a scenario arrive here as arguments.
export interface ApplicationModule {
  enqueueDownload: EnqueueDownloadUseCase;
  getUserQueueStatus: GetUserQueueStatusUseCase;
  downloadJob: DownloadJobUseCase;
  deliverJob: DeliverJobUseCase;
  recoverStuckJobs: RecoverStuckJobsUseCase;
  requeueBlockedJobs: RequeueBlockedJobsUseCase;
}

export function buildApplication(infra: InfrastructureModule, config: AppConfig): ApplicationModule {
  const downloadJob = new DownloadJobUseCase({
    queue: infra.queue,
    downloader: infra.downloader,
    resources: infra.resources,
    caches: infra.caches,
    archives: infra.archives,
    notifier: infra.notifier,
    errorLog: infra.errorLog,
    maxFileSizeBytes: config.maxFileSizeBytes,
    registerPlaylistEntryOrigin: (childJobId, userId) => infra.replyRefs.save(childJobId, userId, null),
    stagedFile: infra.stagedFile,
    clock: infra.clock,
  });

  return {
    enqueueDownload: new EnqueueDownloadUseCase(infra.queue),
    getUserQueueStatus: new GetUserQueueStatusUseCase(infra.queue),
    downloadJob,
    deliverJob: new DeliverJobUseCase({
      queue: infra.queue,
      resources: infra.resources,
      caches: infra.caches,
      notifier: infra.notifier,
      errorLog: infra.errorLog,
      stagedFile: infra.stagedFile,
      clock: infra.clock,
    }),
    recoverStuckJobs: new RecoverStuckJobsUseCase({
      queue: infra.queue,
      notifier: infra.notifier,
      stagedFile: infra.stagedFile,
      clock: infra.clock,
    }),
    requeueBlockedJobs: new RequeueBlockedJobsUseCase(infra.queue),
  };
}
