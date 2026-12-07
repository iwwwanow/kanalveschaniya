import { describe, expect, test } from "bun:test";
import { BlockReason, QueueStatus } from "../src/domain";
import {
  openTelegramDb,
  registerSecret,
  SqliteErrorLogRepository,
  SqliteQueueRepository,
  SqliteResourceRepository,
  SqliteTelegramReplyRefsRepository,
  SqliteTelegramResourceRefsStore,
  SqliteTelegramUsersRepository,
} from "../src/infrastructure";
import { newAppDb, tmpDir } from "./harness";

describe("queue repository", () => {
  test("enqueue returns the new id; findPending* see pending/processing jobs only", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);

    const a = await queue.enqueue({ url: "http://a", userId: 1, resourceId: "ra" });
    const b = await queue.enqueue({ url: "http://b", userId: 1 });
    expect(b).toBeGreaterThan(a);

    expect((await queue.findPendingByUrl("http://a"))?.id).toBe(a);
    expect((await queue.findPendingByResourceId("ra"))?.id).toBe(a);
    expect((await queue.findPendingByResourceId("nope"))).toBeNull();

    await queue.updateStatus(a, QueueStatus.Done);
    expect(await queue.findPendingByUrl("http://a")).toBeNull();
  });

  test("claim takes the oldest claimable job, marks it processing, and skips jobs whose retry_after is in the future", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const later = await queue.enqueue({ url: "http://later", userId: 1 });
    const now = await queue.enqueue({ url: "http://now", userId: 1 });
    await queue.updateStatus(later, QueueStatus.Pending, { retryAfter: Math.floor(Date.now() / 1000) + 3600 });

    const claimed = await queue.claim();
    expect(claimed?.id).toBe(now);
    expect(claimed?.status).toBe(QueueStatus.Processing);
    expect(await queue.claim()).toBeNull(); // the other one waits for its backoff
    expect((await queue.findStuckProcessing()).map((j) => j.id)).toEqual([now]);
  });

  test("updateStatus changes only the fields in the patch", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const id = await queue.enqueue({ url: "http://a", userId: 1 });
    await queue.updateStatus(id, QueueStatus.Failed, { error: "boom", blockReason: BlockReason.Drm, retries: 2 });
    await queue.updateStatus(id, QueueStatus.Pending, { retryAfter: 123 });

    const row = db.query<Record<string, unknown>, [number]>("SELECT * FROM queue WHERE id = ?").get(id)!;
    expect(row).toMatchObject({ status: "pending", error: "boom", block_reason: "drm", retries: 2, retry_after: 123 });

    await queue.updateStatus(id, QueueStatus.Done, { error: null, blockReason: null });
    expect(db.query<Record<string, unknown>, [number]>("SELECT * FROM queue WHERE id = ?").get(id)).toMatchObject({
      status: "done",
      error: null,
      block_reason: null,
    });
  });
});

describe("queue repository: delivery stage", () => {
  const past = () => Math.floor(Date.now() / 1000) - 10;
  const future = () => Math.floor(Date.now() / 1000) + 3600;

  test("a downloaded job carries its staged file; new columns default sensibly", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const id = await queue.enqueue({ url: "http://a", userId: 1 });
    const fresh = (await queue.claim())!;
    expect([fresh.filePath, fresh.deliverRetries, fresh.deliverRetryAfter]).toEqual([null, 0, null]);

    await queue.updateStatus(id, QueueStatus.Downloaded, { filePath: "/tmp/ytdlp/staged-1.mp3" });
    const row = db.query<Record<string, unknown>, [number]>("SELECT * FROM queue WHERE id = ?").get(id)!;
    expect(row).toMatchObject({ status: "downloaded", file_path: "/tmp/ytdlp/staged-1.mp3", deliver_retries: 0 });
  });

  test("claimForDelivery takes the oldest downloaded job whose backoff has passed and marks it delivering", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const waiting = await queue.enqueue({ url: "http://waiting", userId: 1 });
    const ready = await queue.enqueue({ url: "http://ready", userId: 1 });
    const pending = await queue.enqueue({ url: "http://pending", userId: 1 });
    await queue.updateStatus(waiting, QueueStatus.Downloaded, { filePath: "/f1", deliverRetryAfter: future() });
    await queue.updateStatus(ready, QueueStatus.Downloaded, { filePath: "/f2", deliverRetryAfter: past() });

    const claimed = await queue.claimForDelivery();
    expect(claimed).toMatchObject({ id: ready, status: QueueStatus.Delivering, filePath: "/f2" });
    expect(await queue.claimForDelivery()).toBeNull(); // the other waits for its backoff; pending isn't deliverable
    expect((await queue.findStuckDelivering()).map((j) => j.id)).toEqual([ready]);
    expect((await queue.claim())?.id).toBe(pending); // the download claim ignores delivery states
  });

  test("a job in a delivery state still counts as active (no duplicate enqueue)", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);
    const id = await queue.enqueue({ url: "http://a", userId: 1, resourceId: "ra" });
    for (const status of [QueueStatus.Downloaded, QueueStatus.Delivering]) {
      await queue.updateStatus(id, status);
      expect((await queue.findPendingByUrl("http://a"))?.id).toBe(id);
      expect((await queue.findPendingByResourceId("ra"))?.id).toBe(id);
    }
  });
});

describe("queue repository: blocked reasons", () => {
  test("requeueByBlockReason releases only the matching reason and staggers retry_after", async () => {
    const { db } = newAppDb();
    const queue = new SqliteQueueRepository(db);

    const blocked = async (url: string, reason: BlockReason) => {
      const id = await queue.enqueue({ url, userId: 1 });
      await queue.updateStatus(id, QueueStatus.Failed, { error: reason, blockReason: reason, retries: 2 });
      return id;
    };
    const first = await blocked("http://geo-1", BlockReason.Geo);
    const second = await blocked("http://geo-2", BlockReason.Geo);
    const drm = await blocked("http://drm", BlockReason.Drm);

    await queue.requeueByBlockReason(BlockReason.Geo, QueueStatus.Pending, 30);

    const row = (id: number) =>
      db
        .query<
          { status: string; retries: number; error: string | null; block_reason: string | null; retry_after: number },
          [number]
        >("SELECT status, retries, error, block_reason, retry_after FROM queue WHERE id = ?")
        .get(id)!;

    for (const id of [first, second]) {
      expect(row(id)).toMatchObject({ status: "pending", retries: 0, error: null, block_reason: null });
    }
    // `retry_after = unixepoch() + rn * stagger`: the oldest released job is claimable now, the next in 30s.
    expect(row(second).retry_after - row(first).retry_after).toBe(30);

    // A job blocked for another reason is left alone.
    expect(row(drm)).toMatchObject({ status: "failed", retries: 2, block_reason: "drm", error: "drm" });
  });
});

describe("resource / error log repositories", () => {
  test("resource: save overwrites the row (title, duration) and refreshes it; missing title/duration read as empty", async () => {
    const { db } = newAppDb();
    const repo = new SqliteResourceRepository(db);

    await repo.save({ resourceId: "r", url: "http://old", title: "Old", duration: 10 });
    await repo.save({ resourceId: "r", url: "http://new", title: "New", duration: 20 });
    expect(await repo.findByResourceId("r")).toEqual({ resourceId: "r", url: "http://new", title: "New", duration: 20 });
    expect(await repo.findByResourceId("missing")).toBeNull();

    db.run("INSERT INTO resource (resource_id, url) VALUES ('bare', 'http://bare')");
    expect(await repo.findByResourceId("bare")).toEqual({ resourceId: "bare", url: "http://bare", title: "", duration: 0 });
  });

  test("error log: every failure is appended", async () => {
    const { db } = newAppDb();
    const repo = new SqliteErrorLogRepository(db);
    await repo.add(1, "http://a", "first");
    await repo.add(1, "http://a", "second");
    expect(db.query<{ c: number }, []>("SELECT COUNT(*) c FROM error_log").get()!.c).toBe(2);
  });

  test("redaction: a registered secret never reaches error_log or queue.error", async () => {
    const { db } = newAppDb();
    const secret = "repo-test-secret-0123456789";
    registerSecret(secret);

    await new SqliteErrorLogRepository(db).add(1, "http://a", `boom ${secret}`);
    expect(db.query<{ error: string }, []>("SELECT error FROM error_log").get()!.error).toBe("boom [REDACTED]");

    const queue = new SqliteQueueRepository(db);
    const id = await queue.enqueue({ url: "http://b", userId: 1 });
    await queue.updateStatus(id, QueueStatus.Failed, { error: `token ${secret}` });
    expect(db.query<{ error: string }, [number]>("SELECT error FROM queue WHERE id = ?").get(id)!.error).toBe(
      "token [REDACTED]",
    );
  });
});

describe("telegram repositories", () => {
  const open = () => openTelegramDb(tmpDir("kv-tg-"));

  test("reply refs: save replaces the previous ref of the same job", async () => {
    const repo = new SqliteTelegramReplyRefsRepository(open());
    await repo.save(1, 100, 5);
    await repo.save(1, 200, null);
    expect(await repo.get(1)).toEqual({ jobId: 1, chatId: 200, messageId: null });
    expect(await repo.get(2)).toBeNull();
  });

  test("resource refs: save replaces the channel message of the same resource", async () => {
    const repo = new SqliteTelegramResourceRefsStore(open());
    await repo.save("r", 1);
    await repo.save("r", 2);
    expect(await repo.get("r")).toEqual({ resourceId: "r", channelMessageId: 2 });
  });

  test("users: the first username wins (insert or ignore)", async () => {
    const db = open();
    const repo = new SqliteTelegramUsersRepository(db);
    await repo.upsert(7, "first");
    await repo.upsert(7, "second");
    expect(db.query<{ username: string }, []>("SELECT username FROM users WHERE user_id = 7").get()!.username).toBe("first");
  });
});
