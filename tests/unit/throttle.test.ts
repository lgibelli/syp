import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SypError } from '@/core/errors';
import { withRetry } from '@/core/retry';
import { backoffDelay, Pacer, SlidingWindowBudget } from '@/core/throttle';

describe('Pacer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('spaces requests by the configured gap', async () => {
    const p = new Pacer({ readGapMs: 100, writeGapMs: 500, createGapMs: 1000, jitterMs: 0 });
    const t0 = Date.now();
    await p.wait('read');
    const w = p.wait('read');
    await vi.advanceTimersByTimeAsync(100);
    await w;
    expect(Date.now() - t0).toBe(100);
  });

  it('slow mode multiplies gaps', async () => {
    const p = new Pacer({ readGapMs: 100, writeGapMs: 100, createGapMs: 100, jitterMs: 0 });
    p.setSlowFactor(3);
    expect(p.gapFor('read')).toBe(300);
  });
});

describe('backoffDelay', () => {
  it('grows and caps', () => {
    const d0 = backoffDelay(0, { baseMs: 1000, maxMs: 10000, jitterRatio: 0 });
    const d3 = backoffDelay(3, { baseMs: 1000, maxMs: 10000, jitterRatio: 0 });
    const d9 = backoffDelay(9, { baseMs: 1000, maxMs: 10000, jitterRatio: 0 });
    expect(d0).toBe(1000);
    expect(d3).toBe(8000);
    expect(d9).toBe(10000);
  });
});

describe('SlidingWindowBudget', () => {
  it('limits requests per window', () => {
    const b = new SlidingWindowBudget(3, 1000);
    const now = 100_000;
    expect(b.waitMs(now)).toBe(0);
    b.record(now);
    b.record(now + 10);
    b.record(now + 20);
    expect(b.remaining(now + 30)).toBe(0);
    expect(b.waitMs(now + 30)).toBe(970);
    expect(b.estimateSeconds(7, now + 30)).toBe(3);
    expect(b.waitMs(now + 1001)).toBe(0);
  });

  it('restores from a snapshot', () => {
    const b = new SlidingWindowBudget(2, 1000, { stamps: [Date.now()] });
    expect(b.remaining()).toBe(1);
  });
});

describe('withRetry', () => {
  it('retries retryable errors and then succeeds', async () => {
    let n = 0;
    const r = await withRetry(
      async () => {
        n++;
        if (n < 3) throw new SypError({ code: 'Network', message: 'x' });
        return 'ok';
      },
      { retries: 5, baseMs: 1, maxMs: 2 },
    );
    expect(r).toBe('ok');
    expect(n).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new SypError({ code: 'NotLoggedIn', message: 'x' });
        },
        { retries: 5, baseMs: 1, maxMs: 2 },
      ),
    ).rejects.toMatchObject({ code: 'NotLoggedIn' });
    expect(n).toBe(1);
  });

  it('gives up after the retry budget', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new SypError({ code: 'RateLimited', message: 'x' });
        },
        { retries: 2, baseMs: 1, maxMs: 2 },
      ),
    ).rejects.toMatchObject({ code: 'RateLimited' });
    expect(n).toBe(3);
  });
});
