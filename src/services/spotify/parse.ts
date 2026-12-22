/**
 * Pure parsers for Spotify's Pathfinder responses. No I/O, unit-tested
 * against recorded fixtures.
 */
import { SypError } from '@/core/errors';
import type { Candidate, PlaylistSummary, Track } from '@/core/model';
import { asArray, asNumber, asString, get, isRecord } from '@/core/util';
import { SPOTIFY_URIS, type SpotifyOperation } from './endpoints';

export interface ParsedTrack {
  track: Track;
  uid?: string;
  /** Spotify's local files cannot be written anywhere; they are exported by metadata only. */
  local: boolean;
}

function parseTrackData(
  data: unknown,
  addedAt?: string,
  wrapperUri?: string,
): ParsedTrack | undefined {
  if (!isRecord(data)) return undefined;
  // Liked Songs (2026-12) carries the URI only on the wrapper: track._uri.
  const uri = asString(data.uri) ?? asString(data._uri) ?? wrapperUri ?? '';
  const name = asString(data.name);
  if (!name) return undefined;
  const typename = asString(data.__typename);
  const local = typename === 'LocalTrack' || uri.startsWith('spotify:local:');
  const artists = asArray(get(data, 'artists', 'items'))
    .map((a) => asString(get(a, 'profile', 'name')) ?? asString(get(a, 'name')))
    .filter((x): x is string => Boolean(x));
  const album = asString(get(data, 'albumOfTrack', 'name')) ?? asString(get(data, 'album', 'name'));
  const durationMs =
    asNumber(get(data, 'duration', 'totalMilliseconds')) ??
    asNumber(get(data, 'trackDuration', 'totalMilliseconds'));
  const rating = asString(get(data, 'contentRating', 'label'));
  const track: Track = {
    title: name,
    artists: artists.length ? artists : ['Unknown Artist'],
    album: album || undefined,
    durationMs,
    explicit: rating ? rating === 'EXPLICIT' : undefined,
    ids: local || !SPOTIFY_URIS.isTrack(uri) ? {} : { spotify: SPOTIFY_URIS.idOf(uri) },
    addedAt,
  };
  return { track, local };
}

export function trackToCandidate(t: Track): Candidate {
  return {
    id: t.ids.spotify ?? '',
    title: t.title,
    artists: t.artists,
    album: t.album,
    durationMs: t.durationMs,
    explicit: t.explicit,
    kind: 'song',
    url: t.ids.spotify ? `https://open.spotify.com/track/${t.ids.spotify}` : undefined,
  };
}

export interface GraphqlErrorInfo {
  messages: string[];
  persistedQueryNotFound: boolean;
}

export function graphqlErrors(json: unknown): GraphqlErrorInfo {
  const errors = asArray(get(json, 'errors'));
  const messages = errors
    .map((e) => asString(get(e, 'message')) ?? JSON.stringify(e))
    .filter(Boolean);
  const codes = errors.map((e) => asString(get(e, 'extensions', 'code')) ?? '');
  const persistedQueryNotFound =
    messages.some((m) => /PersistedQueryNotFound/i.test(m)) ||
    codes.some((c) => /PERSISTED_QUERY_NOT_FOUND/i.test(c));
  return { messages, persistedQueryNotFound };
}

export function parseProfile(json: unknown): { username: string; name?: string } {
  const me = get(json, 'data', 'me', 'profile');
  const username = asString(get(me, 'username'));
  if (!username)
    throw new SypError({
      code: 'EndpointChanged',
      message: 'profileAttributes: no username',
      service: 'spotify',
    });
  return { username, name: asString(get(me, 'name')) };
}

export interface LibraryPage {
  playlists: PlaylistSummary[];
  likedCount?: number;
  totalCount: number;
}

export function parseLibrary(json: unknown, currentUser?: string): LibraryPage {
  const lib = get(json, 'data', 'me', 'libraryV3');
  if (!isRecord(lib))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'libraryV3: unexpected shape',
      service: 'spotify',
    });
  const totalCount = asNumber(lib.totalCount) ?? 0;
  const playlists: PlaylistSummary[] = [];
  let likedCount: number | undefined;
  for (const item of asArray(lib.items)) {
    const data = get(item, 'item', 'data');
    if (!isRecord(data)) continue;
    const typename = asString(data.__typename);
    const uri = asString(data.uri) ?? asString(data._uri) ?? '';
    if (typename === 'PseudoPlaylist' && uri === SPOTIFY_URIS.likedSongs) {
      likedCount = asNumber(data.count);
      continue;
    }
    if (typename !== 'Playlist' || !uri.startsWith('spotify:playlist:')) continue;
    const owner =
      asString(get(data, 'ownerV2', 'data', 'username')) ??
      asString(get(data, 'ownerV2', 'data', 'name'));
    const id = SPOTIFY_URIS.idOf(uri);
    playlists.push({
      service: 'spotify',
      id,
      name: asString(data.name) ?? 'Untitled',
      kind: 'playlist',
      owned: currentUser !== undefined && owner !== undefined ? owner === currentUser : false,
      description: asString(data.description) || undefined,
      url: `https://open.spotify.com/playlist/${id}`,
    });
  }
  return { playlists, likedCount, totalCount };
}

export interface PlaylistPage {
  name?: string;
  description?: string;
  canEditItems?: boolean;
  totalCount: number;
  items: ParsedTrack[];
  /** Entries the service sent, parsed or not: the next offset advances by this. */
  rawCount: number;
  /** Podcast episodes and audiobook chapters, which are not copied. */
  episodes: number;
}

function isEpisode(wrapper: unknown): boolean {
  const typename = asString(get(wrapper, 'data', '__typename'));
  const uri = asString(get(wrapper, '_uri')) ?? asString(get(wrapper, 'data', 'uri')) ?? '';
  return (
    typename === 'Episode' ||
    typename === 'Chapter' ||
    uri.startsWith('spotify:episode:') ||
    uri.startsWith('spotify:chapter:')
  );
}

export function parsePlaylistPage(json: unknown): PlaylistPage {
  const pl = get(json, 'data', 'playlistV2');
  if (!isRecord(pl))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'fetchPlaylist: unexpected shape',
      service: 'spotify',
    });
  const content = get(pl, 'content');
  const items: ParsedTrack[] = [];
  const raw = asArray(get(content, 'items'));
  let episodes = 0;
  for (const it of raw) {
    if (isEpisode(get(it, 'itemV2'))) {
      episodes++;
      continue;
    }
    const parsed = parseTrackData(
      get(it, 'itemV2', 'data'),
      asString(get(it, 'addedAt', 'isoString')),
      asString(get(it, 'itemV2', '_uri')),
    );
    if (parsed) {
      parsed.uid = asString(get(it, 'uid'));
      items.push(parsed);
    }
  }
  return {
    name: asString(pl.name),
    description: asString(pl.description) || undefined,
    canEditItems: get(pl, 'currentUserCapabilities', 'canEditItems') === true,
    totalCount: asNumber(get(content, 'totalCount')) ?? items.length,
    items,
    rawCount: raw.length,
    episodes,
  };
}

export function parseLibraryTracks(json: unknown): {
  totalCount: number;
  items: ParsedTrack[];
  rawCount: number;
} {
  const tracks = get(json, 'data', 'me', 'library', 'tracks');
  if (!isRecord(tracks))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'fetchLibraryTracks: unexpected shape',
      service: 'spotify',
    });
  const items: ParsedTrack[] = [];
  for (const it of asArray(tracks.items)) {
    const parsed = parseTrackData(
      get(it, 'track', 'data'),
      asString(get(it, 'addedAt', 'isoString')),
      asString(get(it, 'track', '_uri')),
    );
    if (parsed) items.push(parsed);
  }
  return {
    totalCount: asNumber(tracks.totalCount) ?? items.length,
    items,
    rawCount: asArray(tracks.items).length,
  };
}

export function parseSearch(json: unknown): Candidate[] {
  const root = get(json, 'data', 'searchV2');
  const items = asArray(get(root, 'tracksV2', 'items')).length
    ? asArray(get(root, 'tracksV2', 'items'))
    : asArray(get(root, 'tracks', 'items'));
  if (!isRecord(root))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'searchTracks: unexpected shape',
      service: 'spotify',
    });
  const out: Candidate[] = [];
  for (const it of items) {
    const data = get(it, 'item', 'data') ?? get(it, 'data');
    const parsed = parseTrackData(data);
    if (!parsed || parsed.local || !parsed.track.ids.spotify) continue;
    const playable = get(data, 'playability', 'playable');
    const c = trackToCandidate(parsed.track);
    if (playable === false) c.available = false;
    out.push(c);
  }
  return out;
}

/**
 * The mutation is named addToPlaylist, but since 2026-12 the answer is
 * `data.addItemsToPlaylist` with `__typename: "AddItemsToPlaylistPayload"`
 * (no "Success"). Older players answered `data.addToPlaylist` with
 * `AddToPlaylistResponseSuccess`. Accept both; refuse errors and null data.
 */
export function parseAddToPlaylist(json: unknown): boolean {
  if (graphqlErrors(json).messages.length > 0) return false;
  for (const field of ['addItemsToPlaylist', 'addToPlaylist']) {
    const typename = asString(get(json, 'data', field, '__typename'));
    if (typename !== undefined) return !/error|fail|denied|forbidden/i.test(typename);
  }
  return false;
}

export function parseCreatedPlaylist(json: unknown): string {
  const uri = asString(get(json, 'uri'));
  if (!uri || !uri.startsWith('spotify:playlist:')) {
    throw new SypError({
      code: 'EndpointChanged',
      message: 'playlist/v2: no uri in response',
      service: 'spotify',
    });
  }
  return SPOTIFY_URIS.idOf(uri);
}

/**
 * Find persisted-query hashes in a web-player bundle. The bundle registers
 * each operation as `"<name>","query","<sha256>"` (or `mutation`).
 */
export function extractHashes(
  bundle: string,
  ops: readonly SpotifyOperation[],
): Partial<Record<SpotifyOperation, string>> {
  const out: Partial<Record<SpotifyOperation, string>> = {};
  for (const op of ops) {
    const re = new RegExp(`"${op}"\\s*,\\s*"(?:query|mutation)"\\s*,\\s*"([a-f0-9]{64})"`);
    const m = re.exec(bundle);
    if (m?.[1]) out[op] = m[1];
  }
  return out;
}

/** Chunk file names referenced by a bundle (lazy-loaded search code lives there). */
export function extractChunkNames(bundle: string): string[] {
  const names = new Set<string>();
  const re = /["'`](?:\.?\/)?((?:[\w-]+\/)*[\w.-]+\.[a-f0-9]{8,}\.js)["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bundle)) !== null) {
    if (m[1]) names.add(m[1]);
    if (names.size > 200) break;
  }
  return [...names];
}
