/**
 * Amazon Music page agent. Runs in the MAIN world of a music.amazon.* tab
 * and reads the web player's own session config (`window.amznMusic.appConfig`)
 * to authenticate GraphQL calls the way the player does.
 */
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
import { AgentError, base64, doFetch, installAgent, waitFor } from '@/rpc/agent-shared';
import { AMAZON_WEB_API_KEY } from './endpoints';

interface AppConfig {
  accessToken?: string;
  accessTokenExpiresIn?: number;
  deviceId?: string;
  deviceType?: string;
  customerId?: string;
  marketplaceId?: string;
  musicTerritory?: string;
  siteRegion?: string;
  csrf?: { token?: string; ts?: string; rnd?: string };
  displayLanguage?: string;
}

interface AmznMusic {
  appConfig?: AppConfig;
  dynamicConfig?: { loaderPromise?: Promise<unknown> };
}

function amzn(): AmznMusic | undefined {
  return (window as unknown as { amznMusic?: AmznMusic }).amznMusic;
}

async function appConfig(): Promise<AppConfig> {
  const loader = amzn()?.dynamicConfig?.loaderPromise;
  if (loader) {
    try {
      await Promise.race([loader, new Promise((r) => setTimeout(r, 8000))]);
    } catch {
      // fall through to polling
    }
  }
  return waitFor(
    () => {
      const c = amzn()?.appConfig;
      return c?.accessToken && c.deviceId && c.deviceType ? c : undefined;
    },
    { timeoutMs: 10_000, what: 'amznMusic.appConfig' },
  ).catch(() => {
    const c = amzn()?.appConfig;
    if (!c) throw new AgentError('EndpointChanged', 'window.amznMusic.appConfig is not available');
    if (!c.accessToken)
      throw new AgentError('NotLoggedIn', 'Amazon Music has no access token: not logged in');
    return c;
  });
}

export interface AmazonSessionInfo {
  hasAccessToken: boolean;
  hasDevice: boolean;
  customerId?: string;
  marketplaceId?: string;
  musicTerritory?: string;
  siteRegion?: string;
  host: string;
}

async function session(): Promise<AmazonSessionInfo> {
  const c = await appConfig();
  return {
    hasAccessToken: Boolean(c.accessToken),
    hasDevice: Boolean(c.deviceId && c.deviceType),
    customerId: c.customerId,
    marketplaceId: c.marketplaceId,
    musicTerritory: c.musicTerritory,
    siteRegion: c.siteRegion,
    host: location.origin,
  };
}

/** Headers the GraphQL host expects. Also handed to the extension-side transport fallback. */
async function authHeaders(): Promise<Record<string, string>> {
  const c = await appConfig();
  if (!c.accessToken)
    throw new AgentError('NotLoggedIn', 'Amazon Music has no access token: not logged in');
  const payload = JSON.stringify({
    deviceId: c.deviceId,
    deviceType: c.deviceType,
    access_token: c.accessToken,
  });
  const headers: Record<string, string> = {
    authorization: `AmznMusic ${base64(payload)}`,
    'x-api-key': AMAZON_WEB_API_KEY,
  };
  if (c.musicTerritory) headers['music-territory'] = c.musicTerritory;
  return headers;
}

async function request(req: AgentRequest): Promise<AgentResponse> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (req.auth !== false) Object.assign(headers, await authHeaders());
  return doFetch({ ...req, credentials: req.credentials ?? 'omit' }, headers);
}

export function installAmazonAgent(): void {
  installAgent('amazon', { session, request, authHeaders });
}
