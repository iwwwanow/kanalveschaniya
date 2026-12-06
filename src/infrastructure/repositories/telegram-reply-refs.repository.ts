import type { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { TelegramReplyRef, TelegramReplyRefsRepository } from "../../application";
import { telegramReplyRefsTable } from "../db/schema/telegram.schema";

// The contract lives in application/repositories: presentation handlers and the outgoing Telegram
// adapters (NotifierPort, ResourceCachePort) both use it, so it cannot belong to either of them.
// This is the data/telegram.db implementation.

export class SqliteTelegramReplyRefsRepository implements TelegramReplyRefsRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async save(jobId: number, chatId: number, messageId: number | null): Promise<void> {
    this.orm
      .insert(telegramReplyRefsTable)
      .values({ jobId, chatId, messageId })
      .onConflictDoUpdate({ target: telegramReplyRefsTable.jobId, set: { chatId, messageId } })
      .run();
  }

  async get(jobId: number): Promise<TelegramReplyRef | null> {
    const row = this.orm.select().from(telegramReplyRefsTable).where(eq(telegramReplyRefsTable.jobId, jobId)).get();
    return row ? { jobId: row.jobId, chatId: row.chatId, messageId: row.messageId } : null;
  }
}
