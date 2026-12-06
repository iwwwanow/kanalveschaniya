import type { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { telegramResourceRefsTable } from "../db/schema/telegram.schema";

// resource_id → где лежит уже закэшированный файл в канале. Backing store для
// ResourceCachePort. Telegram-понятие, поэтому интерфейс живёт рядом с реализацией.
export interface TelegramResourceRef {
  resourceId: string;
  channelMessageId: number;
}

export interface TelegramResourceRefsRepository {
  save(resourceId: string, channelMessageId: number): Promise<void>;
  get(resourceId: string): Promise<TelegramResourceRef | null>;
}

export class SqliteTelegramResourceRefsRepository implements TelegramResourceRefsRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async save(resourceId: string, channelMessageId: number): Promise<void> {
    this.orm
      .insert(telegramResourceRefsTable)
      .values({ resourceId, channelMessageId })
      .onConflictDoUpdate({ target: telegramResourceRefsTable.resourceId, set: { channelMessageId } })
      .run();
  }

  async get(resourceId: string): Promise<TelegramResourceRef | null> {
    const row = this.orm
      .select()
      .from(telegramResourceRefsTable)
      .where(eq(telegramResourceRefsTable.resourceId, resourceId))
      .get();
    return row ? { resourceId: row.resourceId, channelMessageId: row.channelMessageId } : null;
  }
}
