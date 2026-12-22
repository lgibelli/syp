/**
 * Spotify page agent. Runs in the MAIN world of an open.spotify.com tab.
 * It reads the tokens the sniffer captured and performs the fetches, so
 * every request is indistinguishable from the web player's own.
 */
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
import { AgentError, doFetch, installAgent } from '@/rpc/agent-shared';

const CAPTURE_KEY = '__sypSpotifyCapture';

interface Capture {
  authorization?: string;
  clientToken?: string;
  appVersion?: string;
  capturedAt?: number;
}

export interface SpotifySessionInfo {
  hasToken: boolean;
  capturedAt?: number;
  appVersion?: string;
  hasClientToken: boolean;
  /** Whether the sniffer content script ran in this document. */
  snifferPresent: boolean;
}

function capture(): Capture | undefined {
  return (window as unknown as Record<string, Capture | undefined>)[CAPTURE_KEY];
}

function session(): SpotifySessionInfo {
  const c = capture();
  return {
    hasToken: Boolean(c?.authorization),
    capturedAt: c?.capturedAt,
    appVersion: c?.appVersion,
    hasClientToken: Boolean(c?.clientToken),
    snifferPresent: c !== undefined,
  };
}

async function request(req: AgentRequest): Promise<AgentResponse> {
  const headers: Record<string, string> = {};
  if (req.auth !== false) {
    const c = capture();
    if (!c?.authorization)
      throw new AgentError('NotLoggedIn', 'No Spotify session token captured yet');
    headers.authorization = c.authorization;
    if (c.clientToken) headers['client-token'] = c.clientToken;
    if (c.appVersion) headers['spotify-app-version'] = c.appVersion;
    headers['app-platform'] = 'WebPlayer';
  }
  headers.accept = 'application/json';
  if (req.body !== undefined) headers['content-type'] = 'application/json;charset=UTF-8';
  return doFetch({ ...req, credentials: req.credentials ?? 'same-origin' }, headers);
}

/** URLs of the web-player bundles this document loaded (for hash discovery). */
function scriptUrls(): string[] {
  const urls = new Set<string>();
  const ok = (u: string) => /^https:\/\/open\.spotifycdn\.com\/.+\.js(\?|$)/.test(u);
  for (const s of Array.from(document.scripts)) if (s.src && ok(s.src)) urls.add(s.src);
  try {
    for (const e of performance.getEntriesByType('resource')) if (ok(e.name)) urls.add(e.name);
  } catch {
    // performance API unavailable
  }
  return [...urls];
}

export function installSpotifyAgent(): void {
  installAgent('spotify', {
    session: async () => session(),
    request,
    scriptUrls: async () => scriptUrls(),
  });
}
