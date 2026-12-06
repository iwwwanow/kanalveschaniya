import type { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { TelegramUsersRepository } from "../../application";
import { usersTable } from "../db/schema/telegram.schema";

// The contract lives in application/repositories: the presentation handlers write it, so the
// contract must be importable from presentation. This is the data/telegram.db implementation.

export class SqliteTelegramUsersRepository implements TelegramUsersRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async upsert(userId: number, username: string | null): Promise<void> {
    this.orm.insert(usersTable).values({ userId, username }).onConflictDoNothing().run();
  }
}
