import type { Playlist, Track } from '@/core/model';
import { asArray, asNumber, asString, get, isRecord } from '@/core/util';

/**
 * Importer for the `playlists.json` produced by spotify-backup / spotify_to_ytmusic:
 * `{ playlists: [{ name, tracks: [{ added_at, track: { name, artists, album, duration_ms, external_ids, id, uri } }] }] }`.
 */
export function isSpotifyBackup(value: unknown): boolean {
  const playlists = Array.isArray(value) ? value : get(value, 'playlists');
  const first = asArray(playlists)[0];
  if (!isRecord(first) || !Array.isArray(first.tracks)) return false;
  const t = first.tracks[0];
  return t === undefined || isRecord(get(t, 'track')) || isRecord(get(t, 'album'));
}

function parseTrack(item: unknown): Track | undefined {
  const t = isRecord(get(item, 'track')) ? get(item, 'track') : item;
  const name = asString(get(t, 'name'));
  if (!name) return undefined;
  const artists = asArray(get(t, 'artists'))
    .map((a) => asString(get(a, 'name')))
    .filter((x): x is string => Boolean(x));
  const id = asString(get(t, 'id'));
  const uri = asString(get(t, 'uri')) ?? '';
  const isLocal = get(item, 'is_local') === true || uri.startsWith('spotify:local:');
  const explicit = get(t, 'explicit');
  return {
    title: name,
    artists: artists.length ? artists : ['Unknown Artist'],
    album: asString(get(t, 'album', 'name')) || undefined,
    durationMs: asNumber(get(t, 'duration_ms')),
    isrc: asString(get(t, 'external_ids', 'isrc'))?.toUpperCase() || undefined,
    explicit: typeof explicit === 'boolean' ? explicit : undefined,
    ids: id && !isLocal ? { spotify: id } : {},
    addedAt: asString(get(item, 'added_at')),
  };
}

export function parseSpotifyBackup(value: unknown): Playlist[] {
  const list = asArray(Array.isArray(value) ? value : get(value, 'playlists'));
  const out: Playlist[] = [];
  for (const p of list) {
    const name = asString(get(p, 'name')) ?? 'Untitled';
    const items = asArray(get(p, 'tracks'));
    const tracks = items.map(parseTrack).filter((t): t is Track => t !== undefined);
    const id = asString(get(p, 'id'));
    out.push({
      name,
      description: asString(get(p, 'description')) || undefined,
      kind: /^liked songs$/i.test(name) ? 'liked' : 'playlist',
      source: id
        ? { service: 'spotify', id, url: `https://open.spotify.com/playlist/${id}` }
        : undefined,
      tracks,
    });
  }
  return out;
}
