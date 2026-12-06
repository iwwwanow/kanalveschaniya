import type { ClockPort } from "../../application";

export class SystemClockAdapter implements ClockPort {
  nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
  }
}
