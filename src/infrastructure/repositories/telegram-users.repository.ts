import type { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { usersTable } from "../db/schema/telegram";

// users lives in data/telegram.db — a telegram concept (user_id, username), not a domain
// entity, so no application port; used only by the presentation handlers.
export interface TelegramUsersRepository {
  upsert(userId: number, username: string | null): Promise<void>;
}

export class SqliteTelegramUsersRepository implements TelegramUsersRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async upsert(userId: number, username: string | null): Promise<void> {
    this.orm.insert(usersTable).values({ userId, username }).onConflictDoNothing().run();
  }
}
