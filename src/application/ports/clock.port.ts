// Time is a source of nondeterminism (arch-tst-03): retry_after/deliver_retry_after are computed
// through this port, so a test can pin the clock instead of mocking Date.
export interface ClockPort {
  nowSeconds(): number;
}
