/** Presentation formatters for technical values shown across the bench. */

/** USD cost: 3 decimals under $10, 2 at or above (matches the workflow table in the design). */
export function formatCostUsd(usd: number): string {
  return `$${usd >= 10 ? usd.toFixed(2) : usd.toFixed(3)}`;
}

/** Cents → `$0.12` for the run-context header, or `$0.0012` when it would round to nothing. */
export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(cents > 0 && cents < 1 ? 4 : 2)}`;
}

/** Zero-padded 2-digit node count (`14`, `08`, `02`). */
export function formatNodeCount(n: number): string {
  return String(n).padStart(2, "0");
}

const UNITS = [
  ["d", 86_400],
  ["h", 3600],
  ["m", 60],
] as const;

/** Time since an ISO date, in its largest unit: `3h ago`. */
export function formatAge(date: string, now: number): string {
  const seconds = (now - Date.parse(date)) / 1000;
  for (const [unit, size] of UNITS) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
  }
  return "just now";
}
