/**
 * Every volatile Apple Music value in one place. The request and response
 * shapes match Apple's public Apple Music API docs; the web player's own
 * host (amp-api) accepts the same calls with the page's developer token.
 */
export const APPLE_HOSTS = {
  origin: 'https://music.apple.com',
  amp: 'https://amp-api.music.apple.com',
  ampEdge: 'https://amp-api-edge.music.apple.com',
  apiBase: '/v1',
} as const;

/** The web player's main JS chunk, used only as a fallback to read the public developer token. */
export const APPLE_BUNDLE_RE = /\/assets\/index~[A-Za-z0-9]+\.js/;
/** A complete JWT whose payload starts with the AMPWebPlay issuer claim. */
export const APPLE_DEV_TOKEN_RE =
  /eyJ0eXAiOiJKV1Q[A-Za-z0-9_-]+\.eyJpc3MiOiJBTVBXZWJQbGF5[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

export const APPLE_LIMITS = {
  pageSize: 100,
  /** `filter[isrc]` takes up to 25 ISRCs per request. */
  isrcBatch: 25,
  addBatch: 100,
  searchLimit: 25,
  /** Observed: 429 after about 250-280 requests per rolling hour. */
  hourlyBudgetDefault: 220,
  hourMs: 3600_000,
} as const;

export const APPLE_PATHS = {
  storefront: '/me/storefront',
  account: '/me/account?meta=subscription',
  libraryPlaylists: (limit: number) => `/me/library/playlists?limit=${limit}`,
  libraryPlaylistTracks: (id: string, limit: number) =>
    `/me/library/playlists/${encodeURIComponent(id)}/tracks?limit=${limit}&include=catalog`,
  librarySongs: (limit: number) => `/me/library/songs?limit=${limit}&include=catalog`,
  songsByIsrc: (storefront: string, isrcs: string[]) =>
    `/catalog/${storefront}/songs?filter[isrc]=${isrcs.map(encodeURIComponent).join(',')}`,
  search: (storefront: string, term: string, limit: number) =>
    `/catalog/${storefront}/search?types=songs&term=${encodeURIComponent(term)}&limit=${limit}`,
  createPlaylist: '/me/library/playlists',
  addTracks: (id: string) => `/me/library/playlists/${encodeURIComponent(id)}/tracks`,
  addToLibrary: (ids: string[]) =>
    `/me/library?ids[songs]=${ids.map(encodeURIComponent).join(',')}`,
} as const;

export function ampUrl(path: string): string {
  return `${APPLE_HOSTS.amp}${APPLE_HOSTS.apiBase}${path}`;
}

export function ampEdgeUrl(path: string): string {
  return `${APPLE_HOSTS.ampEdge}${APPLE_HOSTS.apiBase}${path}`;
}

/** `next` links come back as "/v1/me/library/…"; make them absolute on the same host. */
export function resolveNext(next: string | undefined, host: string): string | undefined {
  if (!next) return undefined;
  if (/^https?:\/\//.test(next)) return next;
  return `${host}${next.startsWith('/') ? '' : '/'}${next}`;
}

export function createPlaylistBody(
  name: string,
  description: string | undefined,
  isPublic: boolean,
  trackIds: string[] = [],
): string {
  const body: Record<string, unknown> = {
    attributes: { name, description: description ?? '', isPublic },
  };
  if (trackIds.length)
    body.relationships = { tracks: { data: trackIds.map((id) => ({ id, type: 'songs' })) } };
  return JSON.stringify(body);
}

export function addTracksBody(trackIds: string[]): string {
  return JSON.stringify({ data: trackIds.map((id) => ({ id, type: 'songs' })) });
}
