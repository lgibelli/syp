import { browser } from 'wxt/browser';
import type { ScriptPublicPath } from 'wxt/utils/inject-script';
import { SypError } from '@/core/errors';
import type { ServiceId } from '@/services/hosts';
import { AGENT_GLOBAL, AGENT_PROTOCOL_VERSION, type AgentResult } from './agent-protocol';

/**
 * The function that runs inside the tab. It must not reference anything
 * outside its own body: Chrome serializes it with `Function.toString()`.
 */
function trampoline(globalKey: string, service: string, op: string, args: unknown[]): unknown {
  const g = globalThis as unknown as Record<
    string,
    Record<string, Record<string, unknown>> | undefined
  >;
  const agent = g[globalKey]?.[service];
  const fn = agent?.[op];
  if (typeof fn !== 'function') {
    return {
      ok: false,
      error: { code: 'AgentMissing', message: 'no agent for ' + service + '.' + op },
    };
  }
  return Promise.resolve()
    .then(() => (fn as (...a: unknown[]) => unknown).apply(agent, args))
    .then(
      (value) => ({ ok: true, value }),
      (e: unknown) => {
        const err = (e ?? {}) as {
          code?: string;
          message?: string;
          details?: unknown;
          name?: string;
        };
        return {
          ok: false,
          error: {
            code: err.code ?? err.name ?? 'Unknown',
            message: String(err.message ?? e),
            details: err.details,
          },
        };
      },
    );
}

export interface RpcOptions {
  /** Re-inject the agent if the tab has none (default true). */
  install?: boolean;
}

export function agentPath(service: ServiceId): ScriptPublicPath {
  return `/${service}-agent.js` as ScriptPublicPath;
}

async function execute<T>(
  tabId: number,
  service: ServiceId,
  op: string,
  args: unknown[],
): Promise<AgentResult<T>> {
  let results;
  try {
    results = await browser.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: trampoline,
      args: [AGENT_GLOBAL, service, op, args],
    });
  } catch (e) {
    throw mapInjectionError(e, service);
  }
  const first = results?.[0];
  const result = first?.result as AgentResult<T> | undefined;
  if (!result || typeof result !== 'object' || !('ok' in result)) {
    throw new SypError({
      code: 'AgentUnavailable',
      message: `No result from the ${service} tab`,
      service,
      details: { op, injection: first ? Object.keys(first) : [] },
    });
  }
  return result;
}

export async function installAgent(tabId: number, service: ServiceId): Promise<void> {
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      files: [agentPath(service)],
    });
  } catch (e) {
    throw mapInjectionError(e, service);
  }
}

/** Call an operation on the service's page agent, installing it on demand. */
export async function callAgent<T>(
  tabId: number,
  service: ServiceId,
  op: string,
  args: unknown[] = [],
  opts: RpcOptions = {},
): Promise<T> {
  let result = await execute<T>(tabId, service, op, args);
  if (!result.ok && result.error.code === 'AgentMissing' && opts.install !== false) {
    await installAgent(tabId, service);
    result = await execute<T>(tabId, service, op, args);
  }
  if (result.ok) return result.value;
  throw agentErrorToSypError(result.error, service, op);
}

/** Make sure the tab runs the current agent version. */
export async function ensureAgent(tabId: number, service: ServiceId): Promise<void> {
  const r = await execute<number>(tabId, service, 'version', []);
  if (r.ok && r.value === AGENT_PROTOCOL_VERSION) return;
  await installAgent(tabId, service);
  const again = await execute<number>(tabId, service, 'version', []);
  if (!again.ok) throw agentErrorToSypError(again.error, service, 'version');
}

function agentErrorToSypError(
  err: { code: string; message: string; details?: unknown },
  service: ServiceId,
  op: string,
): SypError {
  const code = ((): SypError['code'] => {
    switch (err.code) {
      case 'NotLoggedIn':
      case 'SessionExpired':
      case 'RateLimited':
      case 'EndpointChanged':
      case 'SubscriptionRequired':
      case 'NotSupported':
        return err.code;
      case 'Timeout':
      case 'Network':
        return 'Network';
      default:
        return 'Unknown';
    }
  })();
  return new SypError({
    code,
    message: err.message,
    service,
    details: {
      op,
      agentCode: err.code,
      ...(typeof err.details === 'object' && err.details
        ? (err.details as Record<string, unknown>)
        : {}),
    },
  });
}

function mapInjectionError(e: unknown, service: ServiceId): SypError {
  const message = e instanceof Error ? e.message : String(e);
  if (/No tab with id|tab was closed|Frame with ID/i.test(message)) {
    return new SypError({ code: 'TabUnavailable', message, service, cause: e });
  }
  if (/Cannot access|permission|not allowed/i.test(message)) {
    return new SypError({ code: 'PermissionDenied', message, service, cause: e });
  }
  return new SypError({ code: 'AgentUnavailable', message, service, cause: e });
}
