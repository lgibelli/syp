import type { Playlist, Track } from '@/core/model';
import { splitArtists } from '@/core/normalize';

/**
 * Best-effort parser for plain-text lists: one track per line as
 * "Artist - Title", "Artist – Title", "Title by Artist" or just "Title".
 * Lines starting with # are comments; "# Playlist: Name" names the playlist.
 */
export function parseTextList(text: string, fallbackName: string): Playlist {
  let name = fallbackName;
  const tracks: Track[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#\s*playlist\s*:\s*(.+)$/i.exec(line);
      if (m?.[1]) name = m[1].trim();
      continue;
    }
    line = line.replace(/^\s*\d+[.)]?\s+/, '');
    let artist = '';
    let title = line;
    const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(line);
    const by = /^(.+?)\s+by\s+(.+)$/i.exec(line);
    if (dash) {
      artist = dash[1]!;
      title = dash[2]!;
    } else if (by) {
      title = by[1]!;
      artist = by[2]!;
    }
    tracks.push({
      title: title.trim(),
      artists: artist ? splitArtists(artist) : ['Unknown Artist'],
      ids: {},
    });
  }
  return { name, kind: 'playlist', tracks };
}
