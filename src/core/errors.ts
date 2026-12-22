import type { ServiceId } from '@/services/hosts';

export type SypErrorCode =
  | 'NotLoggedIn'
  | 'SessionExpired'
  | 'SubscriptionRequired'
  | 'PermissionDenied'
  | 'TabUnavailable'
  | 'AgentUnavailable'
  | 'RateLimited'
  | 'EndpointChanged'
  | 'NotAvailableInRegion'
  | 'NotFound'
  | 'PlaylistFull'
  | 'HardStop'
  | 'Network'
  | 'InvalidInput'
  | 'NotSupported'
  | 'Cancelled'
  | 'Unknown';

export interface SypErrorInit {
  code: SypErrorCode;
  message: string;
  service?: ServiceId;
  /** Whether the same call may succeed if retried after a pause. */
  retryable?: boolean;
  /** Suggested wait before retrying, when known. */
  retryAfterMs?: number;
  /** HTTP status, operation name, truncated body… for the diagnostics report. */
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class SypError extends Error {
  readonly code: SypErrorCode;
  readonly service?: ServiceId;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;

  constructor(init: SypErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'SypError';
    this.code = init.code;
    this.service = init.service;
    this.retryable = init.retryable ?? RETRYABLE_BY_DEFAULT.has(init.code);
    this.retryAfterMs = init.retryAfterMs;
    this.details = init.details;
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      service: this.service,
      retryable: this.retryable,
      retryAfterMs: this.retryAfterMs,
      details: this.details,
    };
  }
}

const RETRYABLE_BY_DEFAULT = new Set<SypErrorCode>(['RateLimited', 'Network']);

export function isSypError(e: unknown): e is SypError {
  return (
    e instanceof SypError ||
    (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'SypError')
  );
}

/** Wrap anything thrown into a SypError without losing the original. */
export function toSypError(e: unknown, fallback: Partial<SypErrorInit> = {}): SypError {
  if (e instanceof SypError) return e;
  if (isSypError(e)) {
    const o = e as unknown as SypErrorInit;
    return new SypError({ ...o, cause: e });
  }
  if (e instanceof DOMException && e.name === 'AbortError') {
    return new SypError({ code: 'Cancelled', message: 'Cancelled', cause: e });
  }
  const message = e instanceof Error ? e.message : String(e);
  const network = e instanceof TypeError && /fetch|network|load failed/i.test(message);
  return new SypError({
    code: fallback.code ?? (network ? 'Network' : 'Unknown'),
    message: fallback.message ?? message,
    service: fallback.service,
    retryable: fallback.retryable,
    details: fallback.details,
    cause: e,
  });
}

/** Human-readable summary for the UI. */
export function describeError(e: unknown): string {
  const err = toSypError(e);
  switch (err.code) {
    case 'NotLoggedIn':
      return 'You are not logged in to this service. Log in on its web player and retry.';
    case 'SessionExpired':
      return 'The session expired. Reload the service tab and retry.';
    case 'SubscriptionRequired':
      return 'This service requires an active subscription for library access.';
    case 'PermissionDenied':
      return 'SYP has no permission to access this service. Grant it from the service list.';
    case 'TabUnavailable':
      return 'The service tab could not be opened or reached.';
    case 'AgentUnavailable':
      return 'SYP could not run inside the service tab. Reload it and retry.';
    case 'RateLimited':
      return 'The service is rate-limiting requests. SYP will slow down and retry.';
    case 'EndpointChanged':
      return 'This service may have changed. Check for an SYP update and run the diagnostics.';
    case 'NotAvailableInRegion':
      return 'Not available in your region.';
    case 'PlaylistFull':
      return 'The destination playlist is full.';
    case 'HardStop':
      return 'The service asked us to stop for now. The job is paused and will resume later.';
    case 'Network':
      return 'A network error happened. SYP will retry.';
    case 'Cancelled':
      return 'Cancelled.';
    default:
      return err.message || 'Something went wrong.';
  }
}
