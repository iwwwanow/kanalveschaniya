import { describe, expect, test } from "bun:test";
import { SqliteQueueRepository } from "../../infrastructure";
import { newAppDb } from "../../../tests/harness";
import { GetUserQueueStatusUseCase } from "./get-user-queue-status.use-case";

describe("getUserQueueStatus", () => {
  test("counts jobs per status for the user", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    db.run("INSERT INTO queue (url,user_id,status) VALUES ('a',1,'done'),('b',1,'done'),('c',1,'pending'),('d',2,'failed')");

    expect(await new GetUserQueueStatusUseCase(queue).execute(1)).toEqual({ done: 2, pending: 1 });
  });
});
