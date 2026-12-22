/**
 * Types shared by the extension and the page agents that run in the web
 * players' MAIN world. This file must stay free of extension imports.
 */

export const AGENT_GLOBAL = '__syp';
export const AGENT_PROTOCOL_VERSION = 1;

export interface AgentRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: string;
  /** Default "include": send the page's cookies. */
  credentials?: 'include' | 'omit' | 'same-origin';
  /** Attach the service's session headers. Default true. */
  auth?: boolean;
  /** Service-specific authorization variant (YouTube Music: 3-hash vs legacy). */
  authMode?: 'full' | 'legacy';
  timeoutMs?: number;
}

export interface AgentResponse {
  status: number;
  ok: boolean;
  url: string;
  /** Lowercased header names. Only CORS-safelisted headers are visible cross-origin. */
  headers: Record<string, string>;
  body: string;
}

export interface AgentErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

export type AgentResult<T> = { ok: true; value: T } | { ok: false; error: AgentErrorShape };

/** Every agent exposes these two; services add more. */
export interface BaseAgentOps {
  /** Protocol version, so an old agent left in a tab can be replaced. */
  version(): number;
  /** Session facts, never raw tokens. */
  session(): Promise<unknown>;
  request(req: AgentRequest): Promise<AgentResponse>;
}
