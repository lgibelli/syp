/**
 * Helpers bundled into every page agent. Runs in the page's MAIN world:
 * no extension APIs, no imports from the extension side.
 */
import {
  AGENT_GLOBAL,
  AGENT_PROTOCOL_VERSION,
  type AgentRequest,
  type AgentResponse,
  type BaseAgentOps,
} from './agent-protocol';

export class AgentError extends Error {
  code: string;
  details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    this.details = details;
  }
}

type AgentRegistry = Record<string, BaseAgentOps & Record<string, unknown>>;

export function installAgent(
  service: string,
  ops: Omit<BaseAgentOps, 'version'> & Record<string, unknown>,
): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const registry = ((g[AGENT_GLOBAL] as AgentRegistry | undefined) ?? {}) as AgentRegistry;
  registry[service] = { version: () => AGENT_PROTOCOL_VERSION, ...ops } as BaseAgentOps &
    Record<string, unknown>;
  g[AGENT_GLOBAL] = registry;
}

export async function doFetch(
  req: AgentRequest,
  extraHeaders: Record<string, string> = {},
): Promise<AgentResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), req.timeoutMs ?? 45_000);
  try {
    const headers: Record<string, string> = { ...extraHeaders, ...(req.headers ?? {}) };
    const resp = await fetch(req.url, {
      method: req.method ?? 'GET',
      headers,
      body: req.body,
      credentials: req.credentials ?? 'include',
      signal: controller.signal,
    });
    const out: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
    const body = await resp.text();
    return { status: resp.status, ok: resp.ok, url: resp.url, headers: out, body };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError')
      throw new AgentError('Timeout', `Request timed out: ${req.url}`);
    throw new AgentError('Network', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timeout);
  }
}

export async function waitFor<T>(
  probe: () => T | undefined | null,
  opts: { timeoutMs: number; intervalMs?: number; what: string },
): Promise<T> {
  const started = Date.now();
  const interval = opts.intervalMs ?? 250;
  for (;;) {
    const v = probe();
    if (v !== undefined && v !== null) return v;
    if (Date.now() - started > opts.timeoutMs)
      throw new AgentError('Timeout', `Timed out waiting for ${opts.what}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

export function readCookie(name: string): string | undefined {
  const parts = document.cookie.split(';');
  for (const p of parts) {
    const i = p.indexOf('=');
    const k = (i >= 0 ? p.slice(0, i) : p).trim();
    if (k === name) return decodeURIComponent(p.slice(i + 1).trim());
  }
  return undefined;
}

export async function sha1Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-1', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function base64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)));
}
