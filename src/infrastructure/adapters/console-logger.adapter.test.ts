import { describe, expect, test } from "bun:test";
import { describeError } from "./console-logger.adapter";
import { registerPattern } from "../shared";
import { TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement } from "../shared";

registerPattern(TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement);

const TOKEN = "123456789:AAH3k2LqZ9xWv-QrS_tUvWxYz01234567_8";

describe("describeError", () => {
  test("keeps the code and drops the url-bearing path of a Bun fetch error", () => {
    // Shape produced by Bun's native fetch (which also backs node-fetch under Bun): no stack,
    // vague message, request url in `path`.
    const err = Object.assign(new Error("Unable to connect. Is the computer able to access the url?"), {
      code: "ECONNRESET",
      path: `https://api.telegram.org/bot${TOKEN}/getUpdates`,
      errno: 0,
    });
    const out = describeError(err);
    expect(out).toBe("Error: Unable to connect. Is the computer able to access the url? (code=ECONNRESET)");
    expect(out).not.toContain(TOKEN);
  });

  test("redacts a token that leaked into the message", () => {
    const err = new Error(`request to https://api.telegram.org/bot${TOKEN}/sendAudio failed`);
    expect(describeError(err)).not.toContain(TOKEN);
  });

  test("stringifies a non-Error throw", () => {
    expect(describeError("plain string")).toBe("plain string");
    expect(describeError(undefined)).toBe("undefined");
  });
});
