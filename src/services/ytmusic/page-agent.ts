/**
 * YouTube Music page agent. Runs in the MAIN world of music.youtube.com.
 * Everything comes from the page: `ytcfg` (client version, visitor data,
 * InnerTube context) and the SAPISID cookies for the Authorization hash.
 */
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
import { AgentError, doFetch, installAgent, readCookie, sha1Hex } from '@/rpc/agent-shared';

const ORIGIN = 'https://music.youtube.com';
const CLIENT_NAME_ID = '67';

interface YtCfgLike {
  get?: (key: string) => unknown;
  data_?: Record<string, unknown>;
}

function cfg<T>(key: string): T | undefined {
  const y = (window as unknown as { ytcfg?: YtCfgLike }).ytcfg;
  try {
    const v = y?.get?.(key) ?? y?.data_?.[key];
    return (v ?? undefined) as T | undefined;
  } catch {
    return undefined;
  }
}

export interface YtmSessionInfo {
  loggedIn: boolean;
  hasSapisid: boolean;
  clientVersion?: string;
  hasVisitorData: boolean;
  sessionIndex?: string;
  delegated: boolean;
  hasUserSessionId: boolean;
  hasContext: boolean;
}

function session(): YtmSessionInfo {
  return {
    loggedIn: cfg<boolean>('LOGGED_IN') === true,
    hasSapisid: Boolean(readCookie('SAPISID') ?? readCookie('__Secure-3PAPISID')),
    clientVersion: cfg<string>('INNERTUBE_CLIENT_VERSION'),
    hasVisitorData: Boolean(cfg<string>('VISITOR_DATA')),
    sessionIndex: cfg<string | number>('SESSION_INDEX')?.toString(),
    delegated: Boolean(cfg<string>('DELEGATED_SESSION_ID')),
    hasUserSessionId: Boolean(cfg<string>('USER_SESSION_ID')),
    hasContext: Boolean(cfg<unknown>('INNERTUBE_CONTEXT')),
  };
}

/**
 * Authorization header. Current form (yt-dlp): three hashes, one per cookie,
 * each `SCHEME ts_sha1("<usid> <ts> <sid> <origin>")[_u]`. Legacy form: a
 * single SAPISIDHASH without the user-session part.
 */
async function authorization(mode: 'full' | 'legacy'): Promise<string> {
  const sapisid = readCookie('SAPISID') ?? readCookie('__Secure-3PAPISID');
  const s1 = readCookie('__Secure-1PAPISID');
  const s3 = readCookie('__Secure-3PAPISID');
  const usid = mode === 'full' ? cfg<string>('USER_SESSION_ID') : undefined;
  const ts = Math.round(Date.now() / 1000).toString();
  const schemes: [string, string | undefined][] =
    mode === 'full'
      ? [
          ['SAPISIDHASH', sapisid],
          ['SAPISID1PHASH', s1],
          ['SAPISID3PHASH', s3],
        ]
      : [['SAPISIDHASH', sapisid]];
  const parts: string[] = [];
  for (const [scheme, sid] of schemes) {
    if (!sid) continue;
    const hash = await sha1Hex([usid, ts, sid, ORIGIN].filter(Boolean).join(' '));
    parts.push(`${scheme} ${ts}_${hash}${usid ? '_u' : ''}`);
  }
  if (parts.length === 0)
    throw new AgentError('NotLoggedIn', 'No SAPISID cookie: not logged in to YouTube Music');
  return parts.join(' ');
}

async function request(req: AgentRequest): Promise<AgentResponse> {
  const headers: Record<string, string> = { accept: '*/*', 'content-type': 'application/json' };
  if (req.auth !== false) {
    headers.authorization = await authorization(req.authMode ?? 'full');
    headers['x-goog-authuser'] = cfg<string | number>('SESSION_INDEX')?.toString() ?? '0';
    const visitor = cfg<string>('VISITOR_DATA');
    if (visitor) headers['x-goog-visitor-id'] = visitor;
    const pageId = cfg<string>('DELEGATED_SESSION_ID');
    if (pageId) headers['x-goog-pageid'] = pageId;
    headers['x-origin'] = ORIGIN;
    headers['x-youtube-client-name'] = CLIENT_NAME_ID;
    const version = cfg<string>('INNERTUBE_CLIENT_VERSION');
    if (version) headers['x-youtube-client-version'] = version;
  }
  let body = req.body;
  if (body && req.url.includes('/youtubei/')) {
    const obj = JSON.parse(body) as Record<string, unknown>;
    if (!obj.context) {
      const context = cfg<unknown>('INNERTUBE_CONTEXT');
      if (!context) throw new AgentError('EndpointChanged', 'ytcfg has no INNERTUBE_CONTEXT');
      obj.context = context;
      body = JSON.stringify(obj);
    }
  }
  return doFetch({ ...req, body, credentials: 'include' }, headers);
}

export function installYtmusicAgent(): void {
  installAgent('ytmusic', { session: async () => session(), request });
}
