import type { Playlist, ServiceId, Track } from '@/core/model';
import { splitArtists } from '@/core/normalize';
import { parseClock } from '@/core/util';

/**
 * Titles and playlist names come from other people, and spreadsheets run cells
 * starting with = + - @ as formulas. An apostrophe in front makes them plain
 * text. In many locales Excel splits CSV files on semicolons, so the text after
 * a separator inside a cell needs the same care. Text that already looks guarded
 * gets one more apostrophe, which makes `unguardCell` an exact inverse.
 */
const FORMULA_AHEAD = `(?=['" ]*[=+\\-@\\t\\r\\n])`;
const CELL_START = '(?<=^|[;\\t\\r\\n])';
const GUARD_RE = new RegExp(CELL_START + FORMULA_AHEAD, 'g');
const UNGUARD_RE = new RegExp(`${CELL_START}'${FORMULA_AHEAD}`, 'g');

export function guardCell(v: string): string {
  return v.replace(GUARD_RE, "'");
}

export function unguardCell(v: string): string {
  return v.replace(UNGUARD_RE, '');
}

/** RFC 4180 writer, safe to open in a spreadsheet. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (raw: string) => {
    const v = guardCell(raw);
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** RFC 4180 reader: quotes, embedded newlines, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.startsWith('﻿') ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim().length > 0));
}

export const CSV_COLUMNS = [
  'Playlist',
  'Track name',
  'Artist name(s)',
  'Album',
  'ISRC',
  'Duration (ms)',
  'Explicit',
  'Added at',
  'Spotify ID',
  'YouTube Music ID',
  'Apple Music ID',
  'Amazon Music ID',
] as const;

const ID_COLUMNS: [ServiceId, string][] = [
  ['spotify', 'Spotify ID'],
  ['ytmusic', 'YouTube Music ID'],
  ['apple', 'Apple Music ID'],
  ['amazon', 'Amazon Music ID'],
];

export function exportCsv(playlists: readonly Playlist[]): string {
  const rows: string[][] = [[...CSV_COLUMNS]];
  for (const p of playlists) {
    for (const t of p.tracks) {
      rows.push([
        p.name,
        t.title,
        t.artists.join(', '),
        t.album ?? '',
        t.isrc ?? '',
        t.durationMs !== undefined ? String(t.durationMs) : '',
        t.explicit === undefined ? '' : t.explicit ? 'true' : 'false',
        t.addedAt ?? '',
        ...ID_COLUMNS.map(([s]) => t.ids[s] ?? ''),
      ]);
    }
  }
  return toCsv(rows);
}

interface ColumnMap {
  playlist?: number;
  title?: number;
  artists?: number;
  album?: number;
  isrc?: number;
  duration?: number;
  explicit?: number;
  addedAt?: number;
  ids: Partial<Record<ServiceId, number>>;
}

/** Match our own, Exportify's and TuneMyMusic's headers. */
export function mapColumns(header: readonly string[]): ColumnMap {
  const map: ColumnMap = { ids: {} };
  header.forEach((raw, i) => {
    const h = raw.trim().toLowerCase();
    if (!h) return;
    if (map.playlist === undefined && /^playlist( name)?$/.test(h)) map.playlist = i;
    else if (map.title === undefined && /^(track ?name|title|name|song( name)?|track)$/.test(h))
      map.title = i;
    else if (
      map.artists === undefined &&
      /^(artist ?name\(s\)|artist ?names?|artists?|artist name\(s\))$/.test(h)
    )
      map.artists = i;
    else if (map.album === undefined && /^(album( name)?)$/.test(h)) map.album = i;
    else if (map.isrc === undefined && /^isrc$/.test(h)) map.isrc = i;
    else if (map.duration === undefined && /^(duration( \(ms\)| \(s\)| ms)?|length|time)$/.test(h))
      map.duration = i;
    else if (map.explicit === undefined && /^explicit$/.test(h)) map.explicit = i;
    else if (map.addedAt === undefined && /^(added ?at|date added|added)$/.test(h)) map.addedAt = i;
    else if (/^(spotify ?(id|uri)|track ?uri|spotify ?track ?id)$/.test(h)) map.ids.spotify = i;
    else if (/^(youtube ?music ?id|ytmusic ?id|video ?id)$/.test(h)) map.ids.ytmusic = i;
    else if (/^(apple ?music ?id|apple ?id)$/.test(h)) map.ids.apple = i;
    else if (/^(amazon ?music ?id|amazon ?id|asin)$/.test(h)) map.ids.amazon = i;
  });
  return map;
}

function parseDurationCell(
  raw: string | undefined,
  header: string | undefined,
): number | undefined {
  if (!raw) return undefined;
  const v = raw.trim();
  if (/^\d+:\d+/.test(v)) return parseClock(v);
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (header && /\(s\)|seconds/i.test(header)) return Math.round(n * 1000);
  // Heuristic: anything below 30,000 is almost certainly seconds, not milliseconds.
  return n < 30_000 ? Math.round(n * 1000) : Math.round(n);
}

function cleanId(service: ServiceId, raw: string | undefined): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  if (service === 'spotify') {
    const m = /^(?:spotify:track:|https?:\/\/open\.spotify\.com\/track\/)?([0-9A-Za-z]{22})/.exec(
      v,
    );
    return m?.[1];
  }
  if (service === 'ytmusic') {
    const m = /(?:v=)?([\w-]{11})$/.exec(v);
    return m?.[1] ?? v;
  }
  return v;
}

export function importCsv(
  text: string,
  fallbackName: string,
): { playlists: Playlist[]; warnings: string[] } {
  const rows = parseCsv(text).map((r) => r.map(unguardCell));
  const warnings: string[] = [];
  if (rows.length < 2) throw new Error('The CSV has no data rows');
  const header = rows[0]!;
  const map = mapColumns(header);
  if (map.title === undefined)
    throw new Error('The CSV has no track title column (expected "Track name" or "Title")');
  if (map.artists === undefined) warnings.push('No artist column found; matching will be weaker.');
  const byPlaylist = new Map<string, Track[]>();
  for (const row of rows.slice(1)) {
    const title = row[map.title]?.trim();
    if (!title) continue;
    const name = (map.playlist !== undefined && row[map.playlist]?.trim()) || fallbackName;
    const artistsRaw = map.artists !== undefined ? (row[map.artists] ?? '') : '';
    const ids: Partial<Record<ServiceId, string>> = {};
    for (const [s, idx] of Object.entries(map.ids) as [ServiceId, number][]) {
      const id = cleanId(s, row[idx]);
      if (id) ids[s] = id;
    }
    const explicitRaw =
      map.explicit !== undefined ? row[map.explicit]?.trim().toLowerCase() : undefined;
    const track: Track = {
      title,
      artists: artistsRaw ? splitArtists(artistsRaw) : ['Unknown Artist'],
      album: map.album !== undefined ? row[map.album]?.trim() || undefined : undefined,
      isrc: map.isrc !== undefined ? row[map.isrc]?.trim().toUpperCase() || undefined : undefined,
      durationMs: parseDurationCell(
        map.duration !== undefined ? row[map.duration] : undefined,
        map.duration !== undefined ? header[map.duration] : undefined,
      ),
      explicit: explicitRaw
        ? explicitRaw === 'true' || explicitRaw === 'yes' || explicitRaw === '1'
        : undefined,
      addedAt: map.addedAt !== undefined ? row[map.addedAt]?.trim() || undefined : undefined,
      ids,
    };
    byPlaylist.set(name, [...(byPlaylist.get(name) ?? []), track]);
  }
  const playlists: Playlist[] = [...byPlaylist.entries()].map(([name, tracks]) => ({
    name,
    kind: 'playlist',
    tracks,
  }));
  return { playlists, warnings };
}
