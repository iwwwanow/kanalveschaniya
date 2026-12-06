import { describe, expect, test } from "bun:test";
import { BlockReason, parseBlockReason } from "./block-reason";

describe("parseBlockReason", () => {
  test("maps known values and drops unknown ones", () => {
    expect(parseBlockReason("geo")).toBe(BlockReason.Geo);
    expect(parseBlockReason("nope")).toBeNull();
    expect(parseBlockReason(null)).toBeNull();
  });
});
