const TIMEOUT_MS = 5000;

/** Rejects if Redis does not answer in time. While it is down, commands wait instead of failing. */
export async function inTime(command: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`the queue did not respond within ${String(TIMEOUT_MS)} ms`));
    }, TIMEOUT_MS);
  });
  try {
    await Promise.race([command, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
