import { SypError, toSypError } from '@/core/errors';
import { withRetry } from '@/core/retry';
import { Pacer, type RequestKind, SlidingWindowBudget } from '@/core/throttle';
import { truncate } from '@/core/util';
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
import { callAgent, ensureAgent } from '@/rpc/page-rpc';
import { ensureServiceTab, reloadTab, tabExists } from '@/rpc/tabs';
import type { ServiceId } from './hosts';
import type { ServiceLimits, ServiceLog, Transport } from './types';

export interface AdapterContext {
  signal?: AbortSignal;
  log?: ServiceLog;
  /** Gap multiplier from the rate preset (1 = normal, 2 = gentle). */
  paceFactor?: number;
  /** Persisted request budget (Apple). */
  budget?: SlidingWindowBudget;
  onBudgetUsed?: () => void;
}

/** Transport that runs the request inside the service tab (the default). */
export class PageTransport implements Transport {
  constructor(
    private readonly service: ServiceId,
    private readonly tabs: TabHandle,
  ) {}

  async request(req: AgentRequest): Promise<AgentResponse> {
    const tabId = await this.tabs.get();
    return callAgent<AgentResponse>(tabId, this.service, 'request', [req]);
  }
}

/** Transport that fetches from the extension origin (needs host permission). */
export class ExtensionTransport implements Transport {
  constructor(private readonly headers: () => Promise<Record<string, string>>) {}

  async request(req: AgentRequest): Promise<AgentResponse> {
    const headers = { ...(req.auth === false ? {} : await this.headers()), ...(req.headers ?? {}) };
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), req.timeoutMs ?? 45_000);
    try {
      const resp = await fetch(req.url, {
        method: req.method ?? 'GET',
        headers,
        body: req.body,
        credentials: 'omit',
        signal: controller.signal,
      });
      const out: Record<string, string> = {};
      resp.headers.forEach((v, k) => {
        out[k.toLowerCase()] = v;
      });
      return {
        status: resp.status,
        ok: resp.ok,
        url: resp.url,
        headers: out,
        body: await resp.text(),
      };
    } catch (e) {
      throw toSypError(e, { code: 'Network' });
    } finally {
      clearTimeout(t);
    }
  }
}

/** Lazily resolves (and re-resolves) the tab that hosts a service. */
export class TabHandle {
  private tabId?: number;

  constructor(private readonly service: ServiceId) {}

  async get(): Promise<number> {
    if (this.tabId !== undefined && (await tabExists(this.tabId))) return this.tabId;
    this.tabId = await ensureServiceTab(this.service);
    await ensureAgent(this.tabId, this.service);
    return this.tabId;
  }

  async reload(): Promise<number> {
    const id = await this.get();
    await reloadTab(id);
    await ensureAgent(id, this.service);
    return id;
  }

  forget(): void {
    this.tabId = undefined;
  }
}

/**
 * Shared plumbing for adapters: pacing, retries, budget, agent calls and
 * response-to-error mapping. Each adapter adds its endpoints and parsers.
 */
export abstract class BaseAdapter {
  abstract readonly id: ServiceId;
  abstract readonly limits: ServiceLimits;
  readonly tabs: TabHandle;
  protected transport!: Transport;
  private pacerInstance?: Pacer;
  protected readonly ctx: AdapterContext;

  constructor(service: ServiceId, ctx: AdapterContext = {}) {
    this.tabs = new TabHandle(service);
    this.ctx = ctx;
  }

  protected get pacer(): Pacer {
    this.pacerInstance ??= new Pacer({
      readGapMs: this.limits.readGapMs * (this.ctx.paceFactor ?? 1),
      writeGapMs: this.limits.writeGapMs * (this.ctx.paceFactor ?? 1),
      createGapMs: this.limits.createGapMs * (this.ctx.paceFactor ?? 1),
      jitterMs: this.limits.jitterMs,
    });
    return this.pacerInstance;
  }

  protected log(line: string): void {
    this.ctx.log?.(`[${this.id}] ${line}`);
  }

  /** Call an operation on this service's page agent. */
  protected async agent<T>(op: string, ...args: unknown[]): Promise<T> {
    const tabId = await this.tabs.get();
    return callAgent<T>(tabId, this.id, op, args);
  }

  /**
   * Paced, budgeted, retried request. Adapters pass a classifier that turns
   * a response into a value or throws a SypError describing what happened.
   */
  protected async request<T>(
    kind: RequestKind,
    req: AgentRequest,
    classify: (resp: AgentResponse) => T,
    opts: { retries?: number; label?: string } = {},
  ): Promise<T> {
    const label = opts.label ?? `${req.method ?? 'GET'} ${req.url.split('?')[0]}`;
    return withRetry(
      async (attempt) => {
        this.ctx.signal?.throwIfAborted();
        await this.pacer.wait(kind, this.ctx.signal);
        if (this.ctx.budget) {
          await this.ctx.budget.acquire(this.ctx.signal);
          this.ctx.onBudgetUsed?.();
        }
        const resp = await this.transport.request(req);
        if (attempt > 0) this.log(`${label}: retry ${attempt} → ${resp.status}`);
        try {
          return classify(resp);
        } catch (e) {
          const err = toSypError(e, { service: this.id });
          if (err.code === 'RateLimited')
            this.pacer.setSlowFactor(Math.min(8, this.pacer.slow * 2));
          throw new SypError({
            ...err,
            code: err.code,
            message: err.message,
            service: this.id,
            retryable: err.retryable,
            retryAfterMs: err.retryAfterMs,
            details: {
              ...(err.details ?? {}),
              label,
              status: resp.status,
              body: truncate(resp.body, 400),
            },
            cause: e,
          });
        }
      },
      {
        retries: opts.retries ?? 3,
        baseMs: 5_000,
        maxMs: 120_000,
        signal: this.ctx.signal,
        onRetry: (err, attempt, wait) =>
          this.log(`${label}: ${err.code}, retry ${attempt + 1} in ${Math.round(wait / 1000)}s`),
      },
    );
  }

  /** Parse JSON leniently; throws EndpointChanged when the body is not JSON. */
  protected json(resp: AgentResponse, label = 'response'): unknown {
    if (!resp.body) return undefined;
    try {
      return JSON.parse(resp.body) as unknown;
    } catch {
      throw new SypError({
        code: 'EndpointChanged',
        message: `${label}: expected JSON`,
        service: this.id,
        details: { status: resp.status, body: truncate(resp.body, 200) },
      });
    }
  }

  /** Default mapping of HTTP statuses to SypErrors for an unexpected response. */
  protected statusError(resp: AgentResponse, label: string): SypError {
    const retryAfter = Number(resp.headers['retry-after']);
    const retryAfterMs =
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined;
    if (resp.status === 401)
      return new SypError({ code: 'SessionExpired', message: `${label}: 401`, service: this.id });
    if (resp.status === 403)
      return new SypError({ code: 'NotLoggedIn', message: `${label}: 403`, service: this.id });
    if (resp.status === 429)
      return new SypError({
        code: 'RateLimited',
        message: `${label}: 429`,
        service: this.id,
        retryAfterMs,
      });
    if (resp.status >= 500)
      return new SypError({
        code: 'Network',
        message: `${label}: ${resp.status}`,
        service: this.id,
        retryable: true,
      });
    return new SypError({
      code: 'EndpointChanged',
      message: `${label}: HTTP ${resp.status}`,
      service: this.id,
    });
  }
}

export function sessionBudget(
  limit: number,
  windowMs: number,
  stamps: number[],
): SlidingWindowBudget {
  return new SlidingWindowBudget(limit, windowMs, { stamps });
}
