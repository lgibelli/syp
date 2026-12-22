/**
 * Apple Music page agent. Runs in the MAIN world of music.apple.com and uses
 * the MusicKit instance the web player configured (developer token, user
 * token, storefront). Fallback: the media-user-token cookie plus the public
 * developer token read from the loaded bundle.
 */
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
import { AgentError, doFetch, installAgent, readCookie, waitFor } from '@/rpc/agent-shared';
import { APPLE_BUNDLE_RE, APPLE_DEV_TOKEN_RE } from './endpoints';

interface MusicKitInstance {
  developerToken?: string;
  musicUserToken?: string;
  isAuthorized?: boolean;
  storefrontId?: string;
}

interface MusicKitGlobal {
  getInstance?: () => MusicKitInstance | undefined;
}

function instance(): MusicKitInstance | undefined {
  try {
    return (window as unknown as { MusicKit?: MusicKitGlobal }).MusicKit?.getInstance?.();
  } catch {
    return undefined;
  }
}

let harvestedDeveloperToken: string | undefined;

async function harvestDeveloperToken(): Promise<string | undefined> {
  if (harvestedDeveloperToken) return harvestedDeveloperToken;
  const scripts = Array.from(document.scripts)
    .map((s) => s.src)
    .filter((src) => APPLE_BUNDLE_RE.test(src));
  for (const src of scripts) {
    try {
      const text = await (await fetch(src, { credentials: 'omit' })).text();
      const m = APPLE_DEV_TOKEN_RE.exec(text);
      if (m) {
        harvestedDeveloperToken = m[0];
        return harvestedDeveloperToken;
      }
    } catch {
      // try the next bundle
    }
  }
  return undefined;
}

async function tokens(): Promise<{
  developerToken: string;
  userToken: string;
  source: 'musickit' | 'cookie';
}> {
  let mk: MusicKitInstance | undefined;
  try {
    mk = await waitFor(
      () => {
        const i = instance();
        return i?.developerToken && i?.musicUserToken ? i : undefined;
      },
      { timeoutMs: 8000, what: 'MusicKit tokens' },
    );
  } catch {
    mk = instance();
  }
  const userToken = mk?.musicUserToken ?? readCookie('media-user-token');
  const developerToken = mk?.developerToken ?? (await harvestDeveloperToken());
  if (!userToken) throw new AgentError('NotLoggedIn', 'No Apple Music user token: not logged in');
  if (!developerToken)
    throw new AgentError(
      'EndpointChanged',
      'Could not read the Apple Music developer token from the page',
    );
  return { developerToken, userToken, source: mk?.musicUserToken ? 'musickit' : 'cookie' };
}

export interface AppleSessionInfo {
  hasUserToken: boolean;
  hasDeveloperToken: boolean;
  isAuthorized?: boolean;
  storefront?: string;
  source: 'musickit' | 'cookie' | 'none';
}

async function session(): Promise<AppleSessionInfo> {
  let mk: MusicKitInstance | undefined;
  try {
    mk = await waitFor(() => (instance()?.developerToken ? instance() : undefined), {
      timeoutMs: 8000,
      what: 'MusicKit',
    });
  } catch {
    mk = instance();
  }
  const cookieToken = readCookie('media-user-token');
  const hasUserToken = Boolean(mk?.musicUserToken ?? cookieToken);
  const hasDeveloperToken = Boolean(mk?.developerToken ?? (await harvestDeveloperToken()));
  return {
    hasUserToken,
    hasDeveloperToken,
    isAuthorized: mk?.isAuthorized,
    storefront: mk?.storefrontId ?? readCookie('itua')?.toLowerCase(),
    source: mk?.musicUserToken ? 'musickit' : cookieToken ? 'cookie' : 'none',
  };
}

async function request(req: AgentRequest): Promise<AgentResponse> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (req.auth !== false) {
    const t = await tokens();
    headers.authorization = `Bearer ${t.developerToken}`;
    headers['media-user-token'] = t.userToken;
  }
  if (req.body !== undefined) headers['content-type'] = 'application/json';
  return doFetch({ ...req, credentials: req.credentials ?? 'same-origin' }, headers);
}

export function installAppleAgent(): void {
  installAgent('apple', { session, request });
}
