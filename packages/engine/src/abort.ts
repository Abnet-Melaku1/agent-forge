/** Largest delay setTimeout honors; anything above fires immediately. */
const MAX_DELAY_MS = 2 ** 31 - 1;

export const clampDelay = (ms: number): number => Math.min(ms, MAX_DELAY_MS);

/** Settles with the promise, or rejects with the abort reason as soon as the signal fires. */
export function orAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

/** Waits, returning early if the signal fires. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, clampDelay(ms));
    signal.addEventListener("abort", finish, { once: true });
  });
}
