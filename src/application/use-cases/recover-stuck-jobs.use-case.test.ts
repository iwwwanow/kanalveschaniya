import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { StagedFileAdapter, SystemClockAdapter, SqliteQueueRepository } from "../../infrastructure";
import { newAppDb, noopLog, rig } from "../../../tests/harness";
import { RecoverStuckJobsUseCase } from "./recover-stuck-jobs.use-case";

interface Row {
  status: string;
  retries: number;
  retry_after: number | null;
  error: string | null;
  block_reason: string | null;
  url: string;
}

function recoverStuckJobs(queue: ReturnType<typeof rig>["queue"]) {
  const notes: unknown[] = [];
  const useCase = new RecoverStuckJobsUseCase({
    queue,
    notifier: {
      notify: async () => {},
      notifyText: async (_id, message) => void notes.push(message),
      notifyPlaylistQueued: async () => {},
    },
    stagedFile: new StagedFileAdapter(),
    clock: new SystemClockAdapter(),
  });
  return { notes, run: () => useCase.execute(noopLog) };
}

describe("recoverStuckJobs: download stage", () => {
  test("a crash counts as an attempt; exhausted jobs become failed/crashed_repeatedly and notify the user", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const notes: unknown[] = [];
    db.run("INSERT INTO queue (url,user_id,status,retries) VALUES ('u1',1,'processing',0),('u2',1,'processing',2)");

    await new RecoverStuckJobsUseCase({
      queue,
      notifier: {
        notify: async () => {},
        notifyText: async (_id, message) => void notes.push(message),
        notifyPlaylistQueued: async () => {},
      },
      stagedFile: new StagedFileAdapter(),
      clock: new SystemClockAdapter(),
    }).execute(noopLog);

    const a = db.query<Row, []>("SELECT * FROM queue WHERE url='u1'").get()!;
    const b = db.query<Row, []>("SELECT * FROM queue WHERE url='u2'").get()!;
    expect([a.status, a.retries]).toEqual(["pending", 1]);
    expect(a.retry_after!).toBeGreaterThan(0);
    expect([b.status, b.block_reason]).toEqual(["failed", "crashed_repeatedly"]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ key: "failure.crashed_repeatedly" });
  });
});

describe("recoverStuckJobs: delivery stage", () => {
  test("a crash mid-delivery counts as a delivery attempt and the job goes back to `downloaded`", async () => {
    const r = rig();
    const staged = await r.runOnce();
    await r.queue.claimForDelivery(); // -> delivering, then the process "dies"
    const { run } = recoverStuckJobs(r.queue);
    await run();

    const row = r.row(staged.id);
    expect([row.status, row.deliver_retries, row.retries]).toEqual(["downloaded", 1, 0]);
    expect(row.deliver_retry_after!).toBeGreaterThan(Date.now() / 1000);
    expect(existsSync(row.file_path!)).toBe(true);
  });

  test("repeated crashes mid-delivery -> failed/crashed_repeatedly, user notified, staged file removed", async () => {
    const r = rig();
    const staged = await r.runOnce();
    r.db.run("UPDATE queue SET status = 'delivering', deliver_retries = 2");
    const { run, notes } = recoverStuckJobs(r.queue);
    await run();

    const row = r.row(staged.id);
    expect([row.status, row.block_reason]).toEqual(["failed", "crashed_repeatedly"]);
    expect(row.file_path).toBeNull();
    expect(existsSync(staged.file_path!)).toBe(false);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ key: "failure.crashed_repeatedly" });
  });
});
