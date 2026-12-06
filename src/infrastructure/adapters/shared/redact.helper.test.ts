import { describe, expect, test } from "bun:test";
import { redact, registerPattern, registerSecret } from "./redact.helper";
import { TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement } from "./telegram-token.helper";

// Boot registers the transport shapes; the tests do the same.
registerPattern(TELEGRAM_TOKEN_PATTERN, telegramTokenReplacement);

const TOKEN = "123456789:AAH3k2LqZ9xWv-QrS_tUvWxYz01234567_8";

describe("redact", () => {
  test("masks a token inside a Bot API url", () => {
    const out = redact(`request to https://api.telegram.org/bot${TOKEN}/getUpdates failed`);
    expect(out).toBe("request to https://api.telegram.org/bot123456789:[REDACTED]/getUpdates failed");
    expect(out).not.toContain(TOKEN);
  });

  test("masks a bare token with no bot/ prefix", () => {
    expect(redact(`BOT_TOKEN=${TOKEN}`)).toBe("BOT_TOKEN=123456789:[REDACTED]");
  });

  test("masks every occurrence", () => {
    const out = redact(`${TOKEN} and again ${TOKEN}`);
    expect(out).not.toContain(TOKEN);
    expect(out.match(/\[REDACTED\]/g)).toHaveLength(2);
  });

  test("leaves ordinary text alone", () => {
    const line = "job 42 | https://soundcloud.com/x/y | duration=1:23 | resource_id=abc";
    expect(redact(line)).toBe(line);
  });

  test("masks a registered secret that no pattern would catch", () => {
    const odd = "not-a-telegram-shaped-secret-value";
    registerSecret(odd);
    expect(redact(`token is ${odd}`)).toBe("token is [REDACTED]");
  });
});
