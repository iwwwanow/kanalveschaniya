import type { Database } from "bun:sqlite";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import {
  QueueStatus,
  parseBlockReason,
  type BlockReason,
  type QueueItem,
  type QueueRepository,
} from "../../application";
import { redact } from "../adapters/shared";
import { queueTable } from "../db/schema/app.schema";

type QueueRow = typeof queueTable.$inferSelect;

function toQueueItem(row: QueueRow): QueueItem {
  return {
    id: row.id,
    url: row.url,
    resourceId: row.resourceId,
    userId: row.userId,
    status: row.status,
    error: row.error,
    blockReason: parseBlockReason(row.blockReason),
    retries: row.retries,
    retryAfter: row.retryAfter,
    filePath: row.filePath,
    deliverRetries: row.deliverRetries,
    deliverRetryAfter: row.deliverRetryAfter,
    createdAt: row.createdAt ?? 0,
  };
}

// a resource in any of these states is already on its way — don't enqueue it twice
const ACTIVE = [QueueStatus.Pending, QueueStatus.Processing, QueueStatus.Downloaded, QueueStatus.Delivering];

export class SqliteQueueRepository implements QueueRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async enqueue(item: Pick<QueueItem, "url" | "userId"> & Partial<Pick<QueueItem, "resourceId">>): Promise<number> {
    const row = this.orm
      .insert(queueTable)
      .values({ url: item.url, userId: item.userId, resourceId: item.resourceId ?? null })
      .returning({ id: queueTable.id })
      .get();
    return row.id;
  }

  async findPendingByUrl(url: string): Promise<QueueItem | null> {
    const row = this.orm
      .select()
      .from(queueTable)
      .where(and(eq(queueTable.url, url), inArray(queueTable.status, ACTIVE)))
      .orderBy(asc(queueTable.id))
      .limit(1)
      .get();
    return row ? toQueueItem(row) : null;
  }

  async findPendingByResourceId(resourceId: string): Promise<QueueItem | null> {
    const row = this.orm
      .select()
      .from(queueTable)
      .where(and(eq(queueTable.resourceId, resourceId), inArray(queueTable.status, ACTIVE)))
      .orderBy(asc(queueTable.id))
      .limit(1)
      .get();
    return row ? toQueueItem(row) : null;
  }

  async claim(): Promise<QueueItem | null> {
    const row = this.orm
      .select()
      .from(queueTable)
      .where(
        and(
          eq(queueTable.status, QueueStatus.Pending),
          or(isNull(queueTable.retryAfter), lte(queueTable.retryAfter, sql`unixepoch()`)),
        ),
      )
      .orderBy(asc(queueTable.id))
      .limit(1)
      .get();
    if (!row) return null;
    this.orm.update(queueTable).set({ status: QueueStatus.Processing }).where(eq(queueTable.id, row.id)).run();
    return toQueueItem({ ...row, status: QueueStatus.Processing });
  }

  async claimForDelivery(): Promise<QueueItem | null> {
    const row = this.orm
      .select()
      .from(queueTable)
      .where(
        and(
          eq(queueTable.status, QueueStatus.Downloaded),
          or(isNull(queueTable.deliverRetryAfter), lte(queueTable.deliverRetryAfter, sql`unixepoch()`)),
        ),
      )
      .orderBy(asc(queueTable.id))
      .limit(1)
      .get();
    if (!row) return null;
    this.orm.update(queueTable).set({ status: QueueStatus.Delivering }).where(eq(queueTable.id, row.id)).run();
    return toQueueItem({ ...row, status: QueueStatus.Delivering });
  }

  async setResourceId(id: number, resourceId: string): Promise<void> {
    this.orm.update(queueTable).set({ resourceId }).where(eq(queueTable.id, id)).run();
  }

  async updateStatus(id: number, status: QueueStatus, patch?: Partial<QueueItem>): Promise<void> {
    const set: Partial<typeof queueTable.$inferInsert> = { status };
    if (patch?.error !== undefined) set.error = patch.error === null ? null : redact(patch.error);
    if (patch?.blockReason !== undefined) set.blockReason = patch.blockReason;
    if (patch?.retries !== undefined) set.retries = patch.retries;
    if (patch?.retryAfter !== undefined) set.retryAfter = patch.retryAfter;
    if (patch?.filePath !== undefined) set.filePath = patch.filePath;
    if (patch?.deliverRetries !== undefined) set.deliverRetries = patch.deliverRetries;
    if (patch?.deliverRetryAfter !== undefined) set.deliverRetryAfter = patch.deliverRetryAfter;
    this.orm.update(queueTable).set(set).where(eq(queueTable.id, id)).run();
  }

  // Window function + UPDATE ... FROM: the query builder has no way to express it, so raw sql.
  async requeueByBlockReason(reason: BlockReason, newStatus: QueueStatus, staggerSeconds = 0): Promise<void> {
    this.orm.run(sql`
      UPDATE queue SET status = ${newStatus}, retries = 0, error = NULL, block_reason = NULL,
        retry_after = unixepoch() + ranked.rn * ${staggerSeconds}
      FROM (SELECT id, (ROW_NUMBER() OVER (ORDER BY id) - 1) AS rn FROM queue WHERE block_reason = ${reason}) AS ranked
      WHERE queue.id = ranked.id`);
  }

  async findStuckProcessing(): Promise<QueueItem[]> {
    return this.orm
      .select()
      .from(queueTable)
      .where(eq(queueTable.status, QueueStatus.Processing))
      .all()
      .map(toQueueItem);
  }

  async findStuckDelivering(): Promise<QueueItem[]> {
    return this.orm
      .select()
      .from(queueTable)
      .where(eq(queueTable.status, QueueStatus.Delivering))
      .all()
      .map(toQueueItem);
  }

  async countByStatusForUser(userId: number): Promise<Record<string, number>> {
    const rows = this.orm
      .select({ status: queueTable.status, count: sql<number>`count(*)` })
      .from(queueTable)
      .where(eq(queueTable.userId, userId))
      .groupBy(queueTable.status)
      .all();
    const result: Record<string, number> = {};
    for (const r of rows) result[r.status] = r.count;
    return result;
  }
}
