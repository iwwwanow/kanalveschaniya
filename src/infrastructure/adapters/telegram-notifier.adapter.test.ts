import { describe, expect, test } from "bun:test";
import { BlockReason, failureNotification } from "../../application";
import { t } from "../localization";
import { TelegramNotifierAdapter } from "./telegram-notifier.adapter";

function capture() {
  const sent: string[] = [];
  const notifier = new TelegramNotifierAdapter({
    bot: { telegram: { sendMessage: async (_chat: number, text: string) => void sent.push(text) } } as any,
    botToken: "test-token",
    replyRefs: { get: async () => ({ jobId: 1, chatId: 1, messageId: null }), save: async () => {} },
  });
  return { sent, notifier };
}

async function notifyFailure(notifier: TelegramNotifierAdapter, failure: Parameters<typeof failureNotification>[0]) {
  await notifier.notifyText(1, failureNotification(failure, 50));
}

describe("telegram-notifier failure texts", () => {
  test("every BlockReason has a user-facing text", async () => {
    for (const blockReason of Object.values(BlockReason)) {
      const { sent, notifier } = capture();
      await notifyFailure(notifier, { ok: false, error: "e", retryable: false, blockReason });
      expect(sent[0]?.length ?? 0).toBeGreaterThan(0);
    }
  });

  test("too_large text names the track and the limit", async () => {
    const { sent, notifier } = capture();
    await notifyFailure(notifier, {
      ok: false,
      error: "technical",
      retryable: false,
      blockReason: BlockReason.TooLarge,
      resource: { resourceId: "r", url: "u", title: "Mix", duration: 1 },
    });
    expect(sent[0]).toContain("Mix");
    expect(sent[0]).toContain("50");
  });

  test("too_long text names the track, its length in minutes and the limit", async () => {
    const { sent, notifier } = capture();
    await notifyFailure(notifier, {
      ok: false,
      error: "technical",
      retryable: false,
      blockReason: BlockReason.TooLong,
      resource: { resourceId: "r", url: "u", title: "Hour mix", duration: 3600 },
    });
    expect(sent[0]).toContain("Hour mix");
    expect(sent[0]).toContain("60");
    expect(sent[0]).toContain("50");
  });

  test("404 and unknown failures use their own texts", async () => {
    const a = capture();
    await notifyFailure(a.notifier, { ok: false, error: "HTTP Error 404: Not Found", retryable: false });
    expect(a.sent[0]).toBe(t("failure.not_found"));
    const b = capture();
    await notifyFailure(b.notifier, { ok: false, error: "boom", retryable: false });
    expect(b.sent[0]).toBe(t("failure.generic"));
  });
});
