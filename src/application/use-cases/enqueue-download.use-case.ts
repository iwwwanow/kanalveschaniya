import type { QueueRepository } from "../repositories";

export interface EnqueueDownloadInput {
  url: string;
  userId: number;
  resourceId?: string | null;
}

export type EnqueueDownloadResult =
  | { status: "queued"; jobId: number }
  | { status: "duplicate"; jobId: number };

// Dedup semantics preserved from the pre-refactor bot handlers: a URL/resourceId already pending
// or processing is not re-queued, and the second requester is NOT attached as a new delivery
// target — only the original job's reply-ref gets notified on completion.
export class EnqueueDownloadUseCase {
  constructor(private readonly queue: QueueRepository) {}

  async execute(input: EnqueueDownloadInput): Promise<EnqueueDownloadResult> {
    const existing = input.resourceId
      ? await this.queue.findPendingByResourceId(input.resourceId)
      : await this.queue.findPendingByUrl(input.url);

    if (existing) {
      return { status: "duplicate", jobId: existing.id };
    }

    const jobId = await this.queue.enqueue({
      url: input.url,
      userId: input.userId,
      resourceId: input.resourceId ?? null,
    });

    return { status: "queued", jobId };
  }
}
