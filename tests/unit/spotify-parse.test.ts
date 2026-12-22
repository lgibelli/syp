import { describe, expect, it } from 'vitest';
import fetchLibraryTracks from '@/services/spotify/fixtures/fetchLibraryTracks.json';
import fetchPlaylist from '@/services/spotify/fixtures/fetchPlaylist.json';
import libraryV3 from '@/services/spotify/fixtures/libraryV3.json';
import misc from '@/services/spotify/fixtures/misc.json';
import searchTracks from '@/services/spotify/fixtures/searchTracks.json';
import {
  createPlaylistBody,
  createPlaylistUrl,
  rootlistAddBody,
  rootlistChangesUrl,
} from '@/services/spotify/endpoints';
import {
  extractChunkNames,
  extractHashes,
  graphqlErrors,
  parseAddToPlaylist,
  parseCreatedPlaylist,
  parseLibrary,
  parseLibraryTracks,
  parsePlaylistPage,
  parseProfile,
  parseSearch,
} from '@/services/spotify/parse';

describe('spotify parsers', () => {
  it('parses a playlist page including local files', () => {
    const page = parsePlaylistPage(fetchPlaylist);
    expect(page.name).toBe('Road Trip');
    expect(page.totalCount).toBe(4);
    expect(page.canEditItems).toBe(true);
    // The podcast episode is counted for paging but not returned as a song.
    expect(page.items.length).toBe(3);
    expect(page.rawCount).toBe(4);
    expect(page.episodes).toBe(1);
    const [a, b, c] = page.items;
    expect(a!.track).toMatchObject({
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      album: 'After Hours',
      durationMs: 200040,
      explicit: false,
      addedAt: '2024-01-02T10:00:00Z',
    });
    expect(a!.track.ids.spotify).toBe('0VjIjW4GlUZAMYd2vXMi3b');
    expect(a!.uid).toBe('uid1');
    expect(b!.track.explicit).toBe(true);
    expect(c!.local).toBe(true);
    expect(c!.track.ids).toEqual({});
    expect(c!.track.durationMs).toBe(180000);
  });

  it('parses the library with the Liked Songs pseudo playlist', () => {
    const lib = parseLibrary(libraryV3, 'lgibelli');
    expect(lib.likedCount).toBe(1234);
    expect(lib.totalCount).toBe(3);
    expect(lib.playlists.map((p) => [p.name, p.owned])).toEqual([
      ["Today's Top Hits", false],
      ['Road Trip', true],
    ]);
    expect(lib.playlists[1]!.url).toContain('/playlist/1A2B3C4D5E6F7G8H9I0JKL');
  });

  it('parses liked tracks', () => {
    const r = parseLibraryTracks(fetchLibraryTracks);
    expect(r.totalCount).toBe(2);
    expect(r.items[0]!.track.artists).toEqual(['Rick Astley']);
    // Live shape (2026-12): the URI is only on the wrapper, not in track.data.
    expect(r.items[0]!.track.ids).toEqual({ spotify: '4cOdK2wGLETKBW3PvgPWqT' });
    expect(r.items[1]!.track.artists).toEqual(['A', 'B']);
  });

  it('parses search results and marks unplayable ones', () => {
    const c = parseSearch(searchTracks);
    expect(c.length).toBe(2);
    expect(c[0]).toMatchObject({ id: '0VjIjW4GlUZAMYd2vXMi3b', kind: 'song', durationMs: 200040 });
    expect(c[1]!.available).toBe(false);
  });

  it('parses profile and write responses', () => {
    expect(parseProfile(misc.profileAttributes)).toEqual({ username: 'lgibelli', name: 'Luca' });
    expect(parseAddToPlaylist(misc.addToPlaylistOk)).toBe(true);
    expect(parseAddToPlaylist(misc.addItemsToPlaylistOk)).toBe(true);
    expect(parseAddToPlaylist(misc.addToPlaylistRefused)).toBe(false);
    expect(parseCreatedPlaylist(misc.created)).toBe('NEWPLAYLIST0000000000X');
    expect(() => parseCreatedPlaylist({})).toThrow();
  });

  it('builds create and library bodies the way the web player does (2026-12)', () => {
    // Exactly what the web player sends; anything more gets a 400.
    expect(JSON.parse(createPlaylistBody('Mix', 'Copied'))).toEqual({
      ops: [
        {
          kind: 'UPDATE_LIST_ATTRIBUTES',
          updateListAttributes: {
            newAttributes: { values: { name: 'Mix', description: 'Copied' } },
          },
        },
      ],
    });

    expect(rootlistChangesUrl('a b')).toBe(
      'https://spclient.wg.spotify.com/playlist/v2/user/a%20b/rootlist/changes',
    );
    const add = JSON.parse(rootlistAddBody('spotify:playlist:X', 1700000000000)) as {
      deltas: { ops: { kind: string; add: { addFirst: boolean; items: unknown[] } }[] }[];
      wantResultingRevisions: boolean;
    };
    expect(add.deltas[0]!.ops[0]).toEqual({
      kind: 'ADD',
      add: {
        addFirst: true,
        items: [
          {
            uri: 'spotify:playlist:X',
            attributes: { timestamp: '1700000000000', formatAttributes: [], availableSignals: [] },
          },
        ],
      },
    });
    expect(add.wantResultingRevisions).toBe(false);

    expect(createPlaylistUrl('PRIVATE')).toBe(
      'https://spclient.wg.spotify.com/playlist/v2/playlist?base-permission=BLOCKED',
    );
    expect(createPlaylistUrl('UNLISTED')).toBe(
      'https://spclient.wg.spotify.com/playlist/v2/playlist',
    );
    const onProfile = JSON.parse(rootlistAddBody('spotify:playlist:X', 1, true)) as {
      deltas: { ops: { add: { items: { attributes: { public?: boolean } }[] } }[] }[];
    };
    expect(onProfile.deltas[0]!.ops[0]!.add.items[0]!.attributes.public).toBe(true);
  });

  it('detects a stale persisted query', () => {
    expect(graphqlErrors(misc.persistedQueryNotFound).persistedQueryNotFound).toBe(true);
    expect(graphqlErrors(misc.addToPlaylistRefused)).toEqual({
      messages: ['Forbidden'],
      persistedQueryNotFound: false,
    });
  });

  it('extracts hashes and chunk names from a bundle', () => {
    const found = extractHashes(misc.bundleSnippet, [
      'fetchPlaylist',
      'addToPlaylist',
      'libraryV3',
    ]);
    expect(found.fetchPlaylist).toBe('a'.repeat(64));
    expect(found.addToPlaylist).toBe('b'.repeat(64));
    expect(found.libraryV3).toBeUndefined();
    expect(extractChunkNames(misc.bundleSnippet)).toEqual(['search.3fa2b1c9d0.js']);
  });

  it('throws EndpointChanged on unexpected shapes', () => {
    expect(() => parsePlaylistPage({ data: {} })).toThrow(/unexpected shape/);
    expect(() => parseLibrary({})).toThrow(/unexpected shape/);
  });
});
