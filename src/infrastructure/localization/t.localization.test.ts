import { describe, expect, test } from "bun:test";
import { TEXT_PARAMS, type TextKey } from "../../application";
import texts from "./ru.localization.json";
import { assertTextsValid, t } from "./t.localization";

describe("ru.localization.json", () => {
  test("every text passes startup validation (no empty texts, no unknown placeholders)", () => {
    expect(() => assertTextsValid()).not.toThrow();
  });

  test("TEXT_PARAMS and the JSON declare the same keys", () => {
    expect(Object.keys(TEXT_PARAMS).sort()).toEqual(Object.keys(texts).sort());
  });

  test("every key renders when all its parameters are given, leaving no {placeholder} behind", () => {
    for (const key of Object.keys(TEXT_PARAMS) as TextKey[]) {
      const params = Object.fromEntries(TEXT_PARAMS[key].map((name) => [name, "X"]));
      expect(t(key, params)).not.toMatch(/\{\w+\}/);
    }
  });

  test("a missing parameter is an error, an extra one is ignored", () => {
    expect(() => t("queue.line", { status: "done" })).toThrow('no value for {count}');
    expect(t("queue.empty", { unused: 1 })).toBe(texts["queue.empty"]);
  });
});
