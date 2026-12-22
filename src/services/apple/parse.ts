/** Pure parsers for amp-api (Apple Music API) responses. */
import { SypError } from '@/core/errors';
import type { Candidate, PlaylistSummary, Track } from '@/core/model';
import { asArray, asNumber, asString, get, isRecord } from '@/core/util';
import { APPLE_DEV_TOKEN_RE } from './endpoints';

export interface SongAttributes {
  name: string;
  artistName: string;
  albumName?: string;
  durationInMillis?: number;
  isrc?: string;
  explicit?: boolean;
  url?: string;
}

function parseAttributes(attrs: unknown): SongAttributes | undefined {
  if (!isRecord(attrs)) return undefined;
  const name = asString(attrs.name);
  if (!name) return undefined;
  const rating = asString(attrs.contentRating);
  return {
    name,
    artistName: asString(attrs.artistName) ?? 'Unknown Artist',
    albumName: asString(attrs.albumName) || undefined,
    durationInMillis: asNumber(attrs.durationInMillis),
    isrc: asString(attrs.isrc) || undefined,
    explicit: rating ? rating === 'explicit' : undefined,
    url: asString(attrs.url) || undefined,
  };
}

export function catalogSongToCandidate(song: unknown): Candidate | undefined {
  const id = asString(get(song, 'id'));
  const a = parseAttributes(get(song, 'attributes'));
  if (!id || !a) return undefined;
  return {
    id,
    title: a.name,
    artists: [a.artistName],
    album: a.albumName,
    durationMs: a.durationInMillis,
    isrc: a.isrc,
    explicit: a.explicit,
    url: a.url,
    kind: 'song',
  };
}

export interface LibrarySongItem {
  track: Track;
  libraryId: string;
  catalogId?: string;
}

/** A library song, enriched with its catalog counterpart when `include=catalog` was used. */
export function parseLibrarySong(item: unknown): LibrarySongItem | undefined {
  const libraryId = asString(get(item, 'id'));
  const lib = parseAttributes(get(item, 'attributes'));
  if (!libraryId || !lib) return undefined;
  const catalog = asArray(get(item, 'relationships', 'catalog', 'data'))[0];
  const cat = parseAttributes(get(catalog, 'attributes'));
  const catalogId =
    asString(get(catalog, 'id')) ?? asString(get(item, 'attributes', 'playParams', 'catalogId'));
  const merged = { ...lib, ...(cat ?? {}) };
  return {
    libraryId,
    catalogId,
    track: {
      title: merged.name,
      artists: [merged.artistName],
      album: merged.albumName,
      durationMs: merged.durationInMillis,
      isrc: merged.isrc,
      explicit: merged.explicit,
      // Library IDs change when items are re-added; only catalog IDs are portable.
      ids: catalogId ? { apple: catalogId } : {},
      addedAt: asString(get(item, 'attributes', 'dateAdded')),
    },
  };
}

export interface Page<T> {
  items: T[];
  next?: string;
  total?: number;
}

export function parseLibraryPlaylists(json: unknown): Page<PlaylistSummary> {
  const data = get(json, 'data');
  if (!Array.isArray(data))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'library playlists: unexpected shape',
      service: 'apple',
    });
  const items: PlaylistSummary[] = [];
  for (const p of data) {
    const id = asString(get(p, 'id'));
    const name = asString(get(p, 'attributes', 'name'));
    if (!id || !name) continue;
    const canEdit = get(p, 'attributes', 'canEdit');
    items.push({
      service: 'apple',
      id,
      name,
      kind: 'playlist',
      owned: canEdit === true,
      description: asString(get(p, 'attributes', 'description', 'standard')) || undefined,
      url: `https://music.apple.com/library/playlist/${id}`,
    });
  }
  return { items, next: asString(get(json, 'next')), total: asNumber(get(json, 'meta', 'total')) };
}

export function parseLibrarySongs(json: unknown): Page<LibrarySongItem> {
  const data = get(json, 'data');
  if (!Array.isArray(data))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'library tracks: unexpected shape',
      service: 'apple',
    });
  const items: LibrarySongItem[] = [];
  for (const d of data) {
    const s = parseLibrarySong(d);
    if (s) items.push(s);
  }
  return { items, next: asString(get(json, 'next')), total: asNumber(get(json, 'meta', 'total')) };
}

export function parseCatalogSongs(json: unknown): Candidate[] {
  const data = get(json, 'data');
  if (!Array.isArray(data))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'catalog songs: unexpected shape',
      service: 'apple',
    });
  return data.map(catalogSongToCandidate).filter((c): c is Candidate => c !== undefined);
}

export function parseSearch(json: unknown): Candidate[] {
  const results = get(json, 'results');
  if (!isRecord(results))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'search: unexpected shape',
      service: 'apple',
    });
  const data = asArray(get(results, 'songs', 'data'));
  return data.map(catalogSongToCandidate).filter((c): c is Candidate => c !== undefined);
}

export function groupByIsrc(cands: Candidate[]): Map<string, Candidate[]> {
  const map = new Map<string, Candidate[]>();
  for (const c of cands) {
    if (!c.isrc) continue;
    const key = c.isrc.toUpperCase();
    map.set(key, [...(map.get(key) ?? []), c]);
  }
  return map;
}

export function parseCreatedPlaylist(json: unknown): { id: string; name?: string } {
  const first = asArray(get(json, 'data'))[0];
  const id = asString(get(first, 'id'));
  if (!id)
    throw new SypError({
      code: 'EndpointChanged',
      message: 'create playlist: no id in response',
      service: 'apple',
    });
  return { id, name: asString(get(first, 'attributes', 'name')) };
}

export function parseStorefront(json: unknown): string | undefined {
  return asString(get(json, 'data', 0, 'id'));
}

export function parseSubscription(json: unknown): boolean | undefined {
  const active = get(json, 'meta', 'subscription', 'active');
  return typeof active === 'boolean' ? active : undefined;
}

export function extractDeveloperToken(bundle: string): string | undefined {
  return APPLE_DEV_TOKEN_RE.exec(bundle)?.[0];
}

export function parseErrorMessage(json: unknown): string | undefined {
  const first = asArray(get(json, 'errors'))[0];
  return (
    asString(get(first, 'title')) ?? asString(get(first, 'detail')) ?? asString(get(first, 'code'))
  );
}
