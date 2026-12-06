import type { QueueRepository } from "../repositories";

// status -> number of the user's jobs in that status.
export class GetUserQueueStatusUseCase {
  constructor(private readonly queue: QueueRepository) {}

  async execute(userId: number): Promise<Record<string, number>> {
    return this.queue.countByStatusForUser(userId);
  }
}
