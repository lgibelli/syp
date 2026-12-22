import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Playlist } from '@/core/model';
import {
  exportCsv,
  guardCell,
  importCsv,
  mapColumns,
  parseCsv,
  toCsv,
  unguardCell,
} from '@/io/csv';
import { baseName, importText } from '@/io/detect';
import { exportFileName, slug } from '@/io/file';
import { isSpotifyBackup, parseSpotifyBackup } from '@/io/spotify-backup';
import { parseSyp, serializeSyp } from '@/io/syp-json';
import { parseTextList } from '@/io/text-list';

const sample: Playlist[] = [
  {
    name: 'Road, "Trip"',
    kind: 'playlist',
    source: { service: 'spotify', id: 'abc', url: 'https://open.spotify.com/playlist/abc' },
    tracks: [
      {
        title: 'Blinding Lights',
        artists: ['The Weeknd'],
        album: 'After Hours',
        durationMs: 200040,
        isrc: 'USUG11904206',
        explicit: false,
        ids: { spotify: '0VjIjW4GlUZAMYd2vXMi3b', ytmusic: '4NRXx6U8ABQ' },
        addedAt: '2024-01-02T10:00:00Z',
      },
      { title: 'Local\nSong', artists: ['Someone', 'Else'], ids: {} },
    ],
  },
  {
    name: 'Liked Songs',
    kind: 'liked',
    tracks: [{ title: 'X', artists: ['Y'], ids: { apple: '123' } }],
  },
];

describe('SYP JSON', () => {
  it('round-trips', () => {
    const text = serializeSyp(sample, 'SYP test');
    const parsed = JSON.parse(text) as { format: string; version: number; playlists: unknown[] };
    expect(parsed.format).toBe('syp');
    expect(parsed.version).toBe(1);
    const back = parseSyp(text);
    expect(back.warnings).toEqual([]);
    expect(back.playlists).toEqual(sample);
  });

  it('preserves unknown fields and warns on newer versions', () => {
    const text = JSON.stringify({
      format: 'syp',
      version: 9,
      custom: 1,
      playlists: [
        { name: 'P', tracks: [{ title: 'T', artists: [], ids: {}, extra: { foo: 'bar' } }] },
      ],
    });
    const r = parseSyp(text);
    expect(r.warnings.length).toBe(1);
    expect(r.playlists[0]!.tracks[0]!.artists).toEqual(['Unknown Artist']);
    expect(r.playlists[0]!.tracks[0]!.extra).toEqual({ foo: 'bar' });
  });

  it('rejects garbage', () => {
    expect(() => parseSyp('{"format":"syp","version":1,"playlists":[{"tracks":[]}]}')).toThrow(
      /Not a valid SYP file/,
    );
  });
});

describe('CSV', () => {
  it('guards formulas behind other separators, and the guard is reversible', () => {
    expect(guardCell('Hits;=HYPERLINK("x")')).toBe('Hits;\'=HYPERLINK("x")');
    expect(guardCell('Hits; "=1+1"')).toBe('Hits;\' "=1+1"');
    expect(guardCell('a\n=1')).toBe("a\n'=1");
    expect(guardCell('Rock; Pop - Best of')).toBe('Rock; Pop - Best of');
    const parts = ['=', '+', '-', "'", '"', ';', '\t', '\n', ' ', 'a'];
    for (const x of parts)
      for (const y of parts)
        for (const z of parts)
          for (const w of parts) {
            const text = x + y + z + w;
            expect(unguardCell(guardCell(text))).toBe(text);
          }
  });

  it('neutralizes spreadsheet formulas and restores the text on import', () => {
    const titles = ['=HYPERLINK("http://x","y")', '+', '-', '@home', "'=kept", "'Til I Collapse"];
    const text = exportCsv([
      {
        name: '=1+1',
        kind: 'playlist',
        tracks: titles.map((title) => ({ title, artists: ['Ed Sheeran'], ids: {} })),
      },
    ]);
    for (const row of parseCsv(text).slice(1))
      for (const cell of row) expect(cell).not.toMatch(/^[=+\-@]/);
    expect(text).toContain("'Til I Collapse");
    expect(text).not.toContain("''Til");
    const [playlist] = importCsv(text, 'x').playlists;
    expect(playlist!.name).toBe('=1+1');
    expect(playlist!.tracks.map((t) => t.title)).toEqual(titles);
  });

  it('writes and reads RFC 4180', () => {
    const rows = [
      ['a', 'b,c', 'd"e', 'f\ng'],
      ['1', '', '3', '4'],
    ];
    const text = toCsv(rows);
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv('﻿x,y\r\n1,2\r\n')).toEqual([
      ['x', 'y'],
      ['1', '2'],
    ]);
  });

  it('exports and imports our own columns', () => {
    const text = exportCsv(sample);
    const r = importCsv(text, 'fallback');
    expect(r.playlists.map((p) => p.name)).toEqual(['Road, "Trip"', 'Liked Songs']);
    const t = r.playlists[0]!.tracks[0]!;
    expect(t).toMatchObject({
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      album: 'After Hours',
      durationMs: 200040,
      isrc: 'USUG11904206',
      explicit: false,
      addedAt: '2024-01-02T10:00:00Z',
    });
    expect(t.ids).toEqual({ spotify: '0VjIjW4GlUZAMYd2vXMi3b', ytmusic: '4NRXx6U8ABQ' });
    expect(r.playlists[0]!.tracks[1]!.title).toBe('Local\nSong');
  });

  it('understands Exportify and TuneMyMusic headers', () => {
    const exportify =
      'Track URI,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms),Added At\nspotify:track:0VjIjW4GlUZAMYd2vXMi3b,Blinding Lights,After Hours,The Weeknd,2020-03-20,200040,2024-01-02T10:00:00Z\n';
    const r1 = importCsv(exportify, 'My list');
    expect(r1.playlists[0]!.name).toBe('My list');
    expect(r1.playlists[0]!.tracks[0]).toMatchObject({
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      album: 'After Hours',
      durationMs: 200040,
      ids: { spotify: '0VjIjW4GlUZAMYd2vXMi3b' },
    });
    const tmm =
      'Track name,Artist name,Album,Playlist name,Type,ISRC\nShape of You,Ed Sheeran,÷,Pop,Song,GBAHS1600463\n';
    const r2 = importCsv(tmm, 'x');
    expect(r2.playlists[0]!.name).toBe('Pop');
    expect(r2.playlists[0]!.tracks[0]!.isrc).toBe('GBAHS1600463');
  });

  it('parses durations in seconds or mm:ss', () => {
    const r = importCsv('Title,Artist,Duration\nA,B,3:21\nC,D,200\nE,F,200000\n', 'x');
    expect(r.playlists[0]!.tracks.map((t) => t.durationMs)).toEqual([201000, 200000, 200000]);
    expect(mapColumns(['Song', 'Artists']).artists).toBe(1);
  });
});

describe('spotify-backup import', () => {
  it('parses the real spotify_to_ytmusic sample', () => {
    const raw = JSON.parse(
      readFileSync('tests/golden/data/spotify-backup-sample.json', 'utf8'),
    ) as unknown;
    expect(isSpotifyBackup(raw)).toBe(true);
    const pls = parseSpotifyBackup(raw);
    expect(pls.length).toBe(1);
    expect(pls[0]!.tracks.length).toBe(38);
    const t = pls[0]!.tracks[0]!;
    expect(t.artists[0]).toBe('The Wombats');
    expect(t.ids.spotify).toMatch(/^[0-9A-Za-z]{22}$/);
    expect(t.durationMs).toBeGreaterThan(0);
    expect(t.isrc).toMatch(/^[A-Z]{2}/);
  });
});

describe('text lists and detection', () => {
  it('parses text lists', () => {
    const p = parseTextList(
      '# Playlist: Mix\n1. Adele - Hello\nShape of You by Ed Sheeran\nJust A Title\n',
      'f',
    );
    expect(p.name).toBe('Mix');
    expect(p.tracks).toEqual([
      { title: 'Hello', artists: ['Adele'], ids: {} },
      { title: 'Shape of You', artists: ['Ed Sheeran'], ids: {} },
      { title: 'Just A Title', artists: ['Unknown Artist'], ids: {} },
    ]);
  });

  it('detects formats', () => {
    expect(importText(serializeSyp(sample, 'x'), 'a.syp.json').format).toBe('syp');
    expect(
      importText(
        readFileSync('tests/golden/data/spotify-backup-sample.json', 'utf8'),
        'playlists.json',
      ).format,
    ).toBe('spotify-backup');
    expect(importText('Track name,Artist name\nA,B\n', 'list.csv').format).toBe('csv');
    expect(importText('A - B\n', 'list.txt').format).toBe('text');
    expect(() => importText('{"x":1}', 'x.json')).toThrow(/Unrecognized JSON/);
    expect(baseName('My List.syp.json')).toBe('My List');
  });

  it('builds file names', () => {
    expect(slug('Röad Trip! / 2024')).toBe('Road-Trip-2024');
    expect(exportFileName('Road Trip', 'csv', new Date('2026-10-21T00:00:00Z'))).toBe(
      'Road-Trip-2026-10-21.csv',
    );
  });
});
