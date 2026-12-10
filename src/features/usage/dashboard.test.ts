import { expect, test } from "bun:test";
import type { LedgerRow } from "./api";
import { describePricing, formatEstimate, formatUsd, rangeBounds, totals } from "./dashboard";

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({ bucket: "2026-12-09", group: "claude", turns: 2, input: 10, output: 5, cache_read: 1, cache_write: 1, thought: 0, cost_reported: 0, cost_estimated: 0.0135, unpriced_turns: 0, ...over });

test("[ADR-0084.D4] small dollar amounts keep their digits and an unknown price is a dash, not zero", () => {
  expect(formatUsd(0)).toBe("$0.00");
  expect(formatUsd(0.0135)).toBe("$0.0135");
  expect(formatUsd(0.5)).toBe("$0.5");
  expect(formatUsd(12.345)).toBe("$12.35");
  expect(formatUsd(0.00001)).toBe("<$0.0001");
  expect(formatEstimate(row({ turns: 3, unpriced_turns: 3, cost_estimated: 0 }))).toBe("—");
  expect(formatEstimate(row({ turns: 3, unpriced_turns: 1 }))).toBe("$0.0135");
});

test("[ADR-0084.D4] the range runs from local midnight N-1 days ago to local midnight tomorrow", () => {
  const { from, to } = rangeBounds(7, new Date(2026, 11, 10, 15, 30));
  expect(new Date(from).getTime()).toBe(new Date(2026, 11, 4).getTime());
  expect(new Date(to).getTime()).toBe(new Date(2026, 11, 11).getTime());
});

test("[ADR-0084.D4] totals add every column and keep the unpriced count", () => {
  const sum = totals([row(), row({ group: "agy", turns: 1, input: 7, unpriced_turns: 1, cost_estimated: 0, cost_reported: 0.02 })]);
  expect([sum.turns, sum.input, sum.unpriced_turns, sum.cost_reported]).toEqual([3, 17, 1, 0.02]);
  expect(totals([]).turns).toBe(0);
});

test("[ADR-0084.D2] the price status line says where prices came from and when they are old", () => {
  expect(describePricing({ state: "refreshing", source: "bundled", fetched_at_ms: null })).toBe("Refreshing prices…");
  expect(describePricing({ state: "stale", source: "bundled", fetched_at_ms: null })).toBe("Built-in snapshot · date unknown · older than 24 hours");
  expect(describePricing({ state: "fresh", source: "downloaded", fetched_at_ms: 0 })).toStartWith("Downloaded · ");
});
