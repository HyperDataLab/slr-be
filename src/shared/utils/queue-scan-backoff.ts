const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 60_000;
const JITTER_FACTOR = 0.2;

/** Prevents queue workers from hammering Firestore while a scan is failing. */
export class QueueScanBackoff {
  private failures = 0;
  private retryAtMs = 0;

  shouldWait(nowMs = Date.now()): boolean {
    return nowMs < this.retryAtMs;
  }

  reset(): void {
    this.failures = 0;
    this.retryAtMs = 0;
  }

  recordFailure(nowMs = Date.now()): number {
    this.failures += 1;
    const exponent = Math.min(this.failures - 1, 10);
    const delayMs = Math.min(BASE_DELAY_MS * (2 ** exponent), MAX_DELAY_MS);
    const jitterMs = Math.round(delayMs * JITTER_FACTOR * (Math.random() * 2 - 1));
    const retryInMs = Math.max(1_000, delayMs + jitterMs);
    this.retryAtMs = nowMs + retryInMs;
    return retryInMs;
  }
}
