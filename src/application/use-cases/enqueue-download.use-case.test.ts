import { describe, expect, test } from "bun:test";
import { QueueStatus, type QueueItem } from "../../domain";
import type { QueueRepository } from "../repositories";
import { EnqueueDownloadUseCase } from "./enqueue-download.use-case";

// Port fakes only (arch-uc-03): no SQLite, no real adapter. The scenario touches three methods of
// the port; the rest is never reached, so the fake carries just those and asserts via the cast.
const pendingJob: QueueItem = {
  id: 7,
  url: "http://x/r1",
  resourceId: "r1",
  userId: 1,
  status: QueueStatus.Pending,
  error: null,
  blockReason: null,
  retries: 0,
  retryAfter: null,
  filePath: null,
  deliverRetries: 0,
  deliverRetryAfter: null,
  createdAt: 0,
};

type EnqueueInput = Parameters<QueueRepository["enqueue"]>[0];

function fakeQueue(overrides: Partial<QueueRepository> = {}) {
  const enqueued: EnqueueInput[] = [];
  const queue = {
    findPendingByUrl: async () => null,
    findPendingByResourceId: async () => null,
    enqueue: async (item: EnqueueInput) => {
      enqueued.push(item);
      return 42;
    },
    ...overrides,
  } as QueueRepository;
  return { queue, enqueued };
}

describe("enqueueDownload: dedup", () => {
  test("a pending job for the same url is returned as a duplicate, nothing is enqueued", async () => {
    const { queue, enqueued } = fakeQueue({ findPendingByUrl: async () => pendingJob });

    const result = await new EnqueueDownloadUseCase(queue).execute({ url: "http://x/r1", userId: 1 });

    expect(result).toEqual({ status: "duplicate", jobId: 7 });
    expect(enqueued).toHaveLength(0);
  });

  test("with a resolved resourceId the lookup goes by resourceId, not by url", async () => {
    const { queue, enqueued } = fakeQueue({
      findPendingByResourceId: async () => pendingJob,
      findPendingByUrl: async () => {
        throw new Error("url lookup must not run when resourceId is known");
      },
    });

    const result = await new EnqueueDownloadUseCase(queue).execute({
      url: "http://x/album",
      userId: 1,
      resourceId: "r1",
    });

    expect(result).toEqual({ status: "duplicate", jobId: 7 });
    expect(enqueued).toHaveLength(0);
  });
});

describe("enqueueDownload: new job", () => {
  test("no pending job: enqueued with the caller's data and the new job id returned", async () => {
    const { queue, enqueued } = fakeQueue();

    const result = await new EnqueueDownloadUseCase(queue).execute({ url: "http://x/r1", userId: 1 });

    expect(result).toEqual({ status: "queued", jobId: 42 });
    expect(enqueued).toEqual([{ url: "http://x/r1", userId: 1, resourceId: null }]);
  });

  test("a known resourceId is passed through to the queue", async () => {
    const { queue, enqueued } = fakeQueue();

    await new EnqueueDownloadUseCase(queue).execute({ url: "http://x/r1", userId: 1, resourceId: "r1" });

    expect(enqueued).toEqual([{ url: "http://x/r1", userId: 1, resourceId: "r1" }]);
  });
});
