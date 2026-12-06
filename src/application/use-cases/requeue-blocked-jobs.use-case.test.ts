import { describe, expect, test } from "bun:test";
import { BlockReason } from "../../domain";
import { SqliteQueueRepository } from "../../infrastructure";
import { newAppDb } from "../../../tests/harness";
import { RequeueBlockedJobsUseCase } from "./requeue-blocked-jobs.use-case";

interface Row {
  status: string;
  retries: number;
  retry_after: number | null;
  error: string | null;
  block_reason: string | null;
  url: string;
}

describe("requeueBlockedJobs", () => {
  test("requeues only the given reason, resets counters and staggers retry_after", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    db.run(
      `INSERT INTO queue (url,user_id,status,block_reason,retries,error) VALUES
       ('g1',1,'failed','geo',3,'e'),('g2',1,'failed','geo',3,'e'),('g3',1,'failed','geo',3,'e'),('d1',1,'failed','drm',3,'e')`,
    );

    await new RequeueBlockedJobsUseCase(queue).execute({ reason: BlockReason.Geo, staggerSeconds: 30 });

    const geo = db.query<Row, []>("SELECT * FROM queue WHERE url LIKE 'g%' ORDER BY id").all();
    expect(geo.every((r) => r.status === "pending" && r.retries === 0 && r.error === null && r.block_reason === null)).toBe(true);
    expect(geo[1]!.retry_after! - geo[0]!.retry_after!).toBe(30);
    expect(geo[2]!.retry_after! - geo[1]!.retry_after!).toBe(30);
    expect(db.query<Row, []>("SELECT * FROM queue WHERE url='d1'").get()!.status).toBe("failed");
  });
});
