/** Pure parsers for Amazon Music GraphQL responses. */
import { SypError } from '@/core/errors';
import type { Candidate, PlaylistSummary, Track } from '@/core/model';
import { asArray, asNumber, asString, get, isRecord } from '@/core/util';

export interface GqlErrorInfo {
  messages: string[];
  unauthorized: boolean;
}

export function gqlErrors(json: unknown): GqlErrorInfo {
  const errors = asArray(get(json, 'errors'));
  const messages = errors.map((e) => asString(get(e, 'message')) ?? JSON.stringify(e));
  const unauthorized = messages.some((m) => /unauthori[sz]ed|forbidden|token|expired/i.test(m));
  return { messages, unauthorized };
}

export function nodeToTrack(node: unknown, extra: { addedAt?: string } = {}): Track | undefined {
  if (!isRecord(node)) return undefined;
  const id = asString(node.id);
  const title = asString(node.title) ?? asString(node.name);
  if (!title) return undefined;
  const artists = asArray(get(node, 'contributingArtists', 'edges'))
    .map((e) => asString(get(e, 'node', 'name')))
    .filter((x): x is string => Boolean(x));
  const duration = asNumber(node.duration);
  return {
    title,
    artists: artists.length ? artists : ['Unknown Artist'],
    album: asString(get(node, 'album', 'title')) || undefined,
    durationMs: duration !== undefined ? Math.round(duration * 1000) : undefined,
    isrc: asString(node.isrc) || undefined,
    ids: id ? { amazon: id } : {},
    addedAt: extra.addedAt,
  };
}

export function trackToCandidate(t: Track, host: string): Candidate | undefined {
  const id = t.ids.amazon;
  if (!id) return undefined;
  return {
    id,
    title: t.title,
    artists: t.artists,
    album: t.album,
    durationMs: t.durationMs,
    isrc: t.isrc,
    kind: 'song',
    url: `${host}/tracks/${id}`,
  };
}

export interface Connection<T> {
  items: T[];
  next?: string;
}

function nextCursor(pageInfo: unknown, current: string | null): string | undefined {
  if (get(pageInfo, 'hasNextPage') !== true) return undefined;
  const token = asString(get(pageInfo, 'token'));
  if (!token || token === current) {
    throw new SypError({
      code: 'EndpointChanged',
      message: 'Amazon pagination: hasNextPage without a new token',
      service: 'amazon',
    });
  }
  return token;
}

export function parsePlaylists(
  json: unknown,
  host: string,
  current: string | null,
): Connection<PlaylistSummary> {
  const conn = get(json, 'data', 'user', 'playlists');
  if (!isRecord(conn))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'user.playlists: unexpected shape',
      service: 'amazon',
    });
  const items: PlaylistSummary[] = [];
  for (const e of asArray(conn.edges)) {
    const node = get(e, 'node');
    const id = asString(get(node, 'id'));
    if (!id) continue;
    items.push({
      service: 'amazon',
      id,
      name: asString(get(node, 'title')) ?? 'Untitled',
      kind: 'playlist',
      owned: true,
      trackCount: asNumber(get(node, 'trackCount')),
      description: asString(get(node, 'description')) || undefined,
      url: `${host}/user-playlists/${id}`,
    });
  }
  return { items, next: nextCursor(conn.pageInfo, current) };
}

export function parsePlaylistTracks(
  json: unknown,
  current: string | null,
): Connection<Track> & { total?: number } {
  const pl = get(json, 'data', 'playlist');
  const conn = get(pl, 'tracks');
  if (!isRecord(conn))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'playlist.tracks: unexpected shape',
      service: 'amazon',
    });
  const items: Track[] = [];
  for (const e of asArray(conn.edges)) {
    const t = nodeToTrack(get(e, 'node'));
    if (t) items.push(t);
  }
  return {
    items,
    next: nextCursor(conn.pageInfo, current),
    total: asNumber(get(pl, 'trackCount')),
  };
}

export function parseLikedTracks(json: unknown, current: string | null): Connection<Track> {
  const conn = get(json, 'data', 'user', 'tracks');
  if (!isRecord(conn))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'user.tracks: unexpected shape',
      service: 'amazon',
    });
  const items: Track[] = [];
  for (const e of asArray(conn.edges)) {
    if ((asString(get(e, 'likeState')) ?? 'LIKE').toUpperCase() !== 'LIKE') continue;
    const t = nodeToTrack(get(e, 'node'));
    if (t) items.push(t);
  }
  return { items, next: nextCursor(conn.pageInfo, current) };
}

export function parseSearch(json: unknown, host: string): Candidate[] {
  const conn = get(json, 'data', 'searchTracks');
  if (!isRecord(conn))
    throw new SypError({
      code: 'EndpointChanged',
      message: 'searchTracks: unexpected shape',
      service: 'amazon',
    });
  const out: Candidate[] = [];
  for (const e of asArray(conn.edges)) {
    const t = nodeToTrack(get(e, 'node'));
    const c = t ? trackToCandidate(t, host) : undefined;
    if (c) out.push(c);
  }
  return out;
}

export function parseCreated(json: unknown): { id: string; title?: string } {
  const node = get(json, 'data', 'createPlaylist');
  const id = asString(get(node, 'id'));
  if (!id)
    throw new SypError({
      code: 'EndpointChanged',
      message: 'createPlaylist: no id in response',
      service: 'amazon',
    });
  return { id, title: asString(get(node, 'title')) };
}

export function parseAppended(json: unknown): boolean {
  return asString(get(json, 'data', 'appendTracks', 'id')) !== undefined;
}

export function parseLikeSet(json: unknown): boolean {
  return (
    get(json, 'data', 'setTrackLikeState') !== null &&
    get(json, 'data', 'setTrackLikeState') !== undefined
  );
}
