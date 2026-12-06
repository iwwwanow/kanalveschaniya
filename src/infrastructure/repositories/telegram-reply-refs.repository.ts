import type { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { telegramReplyRefsTable } from "../db/schema/telegram";

// Единственный тип адреса для ответа юзеру — используется presentation-хендлерами и
// реализациями NotifierPort/ResourceCachePort. Живёт в data/telegram.db. Не доменное
// состояние (application о нём не знает), поэтому интерфейс объявлен здесь, рядом с
// реализацией, а не в application/repositories.
//
// messageId: number | null — у legacy-строк очереди и элементов плейлиста есть чат для
// ответа, но нет конкретного исходного сообщения.
export interface TelegramReplyRef {
  jobId: number;
  chatId: number;
  messageId: number | null;
}

export interface TelegramReplyRefsRepository {
  save(jobId: number, chatId: number, messageId: number | null): Promise<void>;
  get(jobId: number): Promise<TelegramReplyRef | null>;
}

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
