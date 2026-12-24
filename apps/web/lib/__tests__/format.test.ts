import { describe, expect, it } from "vitest";

import { formatAge, formatCents, formatCostUsd, formatNodeCount } from "@/lib/format";

describe("formatCostUsd", () => {
  it("uses 3 decimals below $10", () => {
    // sub-$10 costs keep 3 decimals as in the workflow table
    expect(formatCostUsd(0.421)).toBe("$0.421");
    expect(formatCostUsd(0.002)).toBe("$0.002");
  });

  it("uses 2 decimals at or above $10", () => {
    // larger costs collapse to 2 decimals
    expect(formatCostUsd(12.04)).toBe("$12.04");
  });
});

describe("formatCents", () => {
  it("renders cents as a 2-decimal dollar value", () => {
    // header run-cost shows cents → dollars
    expect(formatCents(12)).toBe("$0.12");
    expect(formatCents(0)).toBe("$0.00");
  });

  it("shows costs below a cent", () => {
    // a typical run costs less than a cent and must not look free
    expect(formatCents(0.12)).toBe("$0.0012");
  });
});

describe("formatNodeCount", () => {
  it("zero-pads to two digits", () => {
    // node counts render as 2-digit mono values
    expect(formatNodeCount(2)).toBe("02");
    expect(formatNodeCount(14)).toBe("14");
  });
});

describe("formatAge", () => {
  it.each([
    [-5, "just now"],
    [59, "just now"],
    [60, "1m ago"],
    [7199, "1h ago"],
    [200_000, "2d ago"],
  ])("describes %i seconds as %s", (seconds, text) => {
    // The clocks of browser and server may differ, so a run can seem to be in the future.
    const date = "2026-01-01T00:00:00.000Z";
    expect(formatAge(date, Date.parse(date) + seconds * 1000)).toBe(text);
  });
});
