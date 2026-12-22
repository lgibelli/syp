import { toSypError, type SypError } from './errors';
import { backoffDelay, type BackoffOptions } from './throttle';
import { sleep } from './util';

export interface RetryOptions extends BackoffOptions {
  /** Number of retries after the first attempt. */
  retries: number;
  signal?: AbortSignal;
  shouldRetry?: (error: SypError, attempt: number) => boolean;
  onRetry?: (error: SypError, attempt: number, waitMs: number) => void;
}

/**
 * Retry `fn` on retryable SypErrors (rate limits, network errors) with
 * exponential backoff, honouring `retryAfterMs` when the service gave one.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: RetryOptions,
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (e) {
      const err = toSypError(e);
      const allowed = opts.shouldRetry ? opts.shouldRetry(err, attempt) : err.retryable;
      if (err.code === 'Cancelled' || !allowed || attempt >= opts.retries) throw err;
      const wait = Math.max(err.retryAfterMs ?? 0, backoffDelay(attempt, opts));
      opts.onRetry?.(err, attempt, wait);
      await sleep(wait, opts.signal);
      attempt++;
    }
  }
}
