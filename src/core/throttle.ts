import { jitter, sleep } from './util';

export type RequestKind = 'read' | 'write' | 'create';

export interface PacerOptions {
  /** Minimum gap between two reads. */
  readGapMs: number;
  /** Minimum gap between two writes (adds to a playlist, likes). */
  writeGapMs: number;
  /** Minimum gap between two playlist creations. */
  createGapMs: number;
  /** Random extra delay added to every gap, in [0, jitterMs). */
  jitterMs: number;
}

/**
 * Human-like pacing per service. Each kind of request has its own lane; a
 * write also pushes back the next read a little so bursts never interleave.
 */
export class Pacer {
  private readonly next: Record<RequestKind, number> = { read: 0, write: 0, create: 0 };
  private slowFactor = 1;

  constructor(private readonly opts: PacerOptions) {}

  /** Multiply every gap (e.g. after a 429). 1 restores normal speed. */
  setSlowFactor(factor: number): void {
    this.slowFactor = Math.max(1, factor);
  }

  get slow(): number {
    return this.slowFactor;
  }

  gapFor(kind: RequestKind): number {
    const base =
      kind === 'read'
        ? this.opts.readGapMs
        : kind === 'write'
          ? this.opts.writeGapMs
          : this.opts.createGapMs;
    return base * this.slowFactor + jitter(0, this.opts.jitterMs);
  }

  async wait(kind: RequestKind, signal?: AbortSignal): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next[kind]);
    const gap = this.gapFor(kind);
    this.next[kind] = at + gap;
    if (kind !== 'read')
      this.next.read = Math.max(
        this.next.read,
        at + Math.min(gap, this.opts.readGapMs * this.slowFactor),
      );
    if (at > now) await sleep(at - now, signal);
  }
}

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  factor?: number;
  /** Fraction of the delay used as random jitter (0.3 = ±30%). */
  jitterRatio?: number;
}

/** Exponential backoff with jitter. `attempt` starts at 0. */
export function backoffDelay(attempt: number, opts: BackoffOptions): number {
  const factor = opts.factor ?? 2;
  const raw = Math.min(opts.maxMs, opts.baseMs * Math.pow(factor, attempt));
  const j = opts.jitterRatio ?? 0.3;
  return Math.round(raw * (1 - j + Math.random() * 2 * j));
}

export interface BudgetSnapshot {
  stamps: number[];
}

/**
 * A sliding-window request budget (e.g. Apple: about 250 requests per hour).
 * Timestamps can be persisted so the budget survives a reload.
 */
export class SlidingWindowBudget {
  private stamps: number[] = [];

  constructor(
    public readonly limit: number,
    public readonly windowMs: number,
    snapshot?: BudgetSnapshot,
  ) {
    if (snapshot) this.stamps = [...snapshot.stamps];
    this.prune();
  }

  private prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    while (this.stamps.length > 0 && this.stamps[0]! <= cutoff) this.stamps.shift();
  }

  /** Milliseconds to wait before the next request fits in the window (0 = now). */
  waitMs(now = Date.now()): number {
    this.prune(now);
    if (this.stamps.length < this.limit) return 0;
    return Math.max(0, this.stamps[0]! + this.windowMs - now);
  }

  record(now = Date.now()): void {
    this.prune(now);
    this.stamps.push(now);
  }

  remaining(now = Date.now()): number {
    this.prune(now);
    return Math.max(0, this.limit - this.stamps.length);
  }

  /** Seconds needed to make `n` more requests at the budget's steady rate. */
  estimateSeconds(n: number, now = Date.now()): number {
    const free = this.remaining(now);
    if (n <= free) return 0;
    const perWindow = this.limit;
    const windows = (n - free) / perWindow;
    return Math.ceil(windows * (this.windowMs / 1000));
  }

  snapshot(): BudgetSnapshot {
    this.prune();
    return { stamps: [...this.stamps] };
  }

  async acquire(signal?: AbortSignal): Promise<void> {
    const w = this.waitMs();
    if (w > 0) await sleep(w, signal);
    this.record();
  }
}
