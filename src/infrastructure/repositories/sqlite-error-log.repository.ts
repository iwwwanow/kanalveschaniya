import type { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { ErrorLogRepository } from "../../application";
import { redact } from "../adapters/shared";
import { errorLogTable } from "../db/schema/app.schema";

export class SqliteErrorLogRepository implements ErrorLogRepository {
  private readonly orm;

  constructor(db: Database) {
    this.orm = drizzle(db);
  }

  async add(jobId: number, url: string, error: string): Promise<void> {
    this.orm.insert(errorLogTable).values({ jobId, url, error: redact(error) }).run();
  }
}
