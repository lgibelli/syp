import { describe, expect, it } from 'vitest';
import { addTracksBody, createPlaylistBody, resolveNext } from '@/services/apple/endpoints';
import catalogSongs from '@/services/apple/fixtures/catalogSongs.json';
import libraryPlaylists from '@/services/apple/fixtures/libraryPlaylists.json';
import libraryTracks from '@/services/apple/fixtures/libraryTracks.json';
import misc from '@/services/apple/fixtures/misc.json';
import search from '@/services/apple/fixtures/search.json';
import {
  extractDeveloperToken,
  groupByIsrc,
  parseCatalogSongs,
  parseCreatedPlaylist,
  parseErrorMessage,
  parseLibraryPlaylists,
  parseLibrarySongs,
  parseSearch,
  parseStorefront,
  parseSubscription,
} from '@/services/apple/parse';

describe('apple parsers', () => {
  it('parses library playlists and canEdit', () => {
    const page = parseLibraryPlaylists(libraryPlaylists);
    expect(page.items.map((p) => [p.id, p.name, p.owned])).toEqual([
      ['p.abc123', 'Road Trip', true],
      ['p.def456', 'From the Mac app', false],
    ]);
    expect(page.items[0]!.description).toBe('Windows down');
    expect(page.next).toBe('/v1/me/library/playlists?offset=100');
    expect(page.total).toBe(101);
    expect(resolveNext(page.next, 'https://amp-api.music.apple.com')).toBe(
      'https://amp-api.music.apple.com/v1/me/library/playlists?offset=100',
    );
  });

  it('parses library tracks with catalog enrichment and keeps catalog ids only', () => {
    const page = parseLibrarySongs(libraryTracks);
    expect(page.items.length).toBe(2);
    const [a, b] = page.items;
    expect(a!.track).toMatchObject({
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      isrc: 'USUG11904206',
      explicit: false,
      durationMs: 200040,
      addedAt: '2024-01-02T00:00:00Z',
    });
    expect(a!.track.ids).toEqual({ apple: '1499378108' });
    expect(a!.libraryId).toBe('i.lib1');
    expect(b!.track.ids).toEqual({});
    expect(b!.track.isrc).toBeUndefined();
  });

  it('parses catalog songs and groups by ISRC', () => {
    const cands = parseCatalogSongs(catalogSongs);
    expect(cands.length).toBe(3);
    const grouped = groupByIsrc(cands);
    expect(grouped.get('USUG11904206')!.map((c) => c.id)).toEqual(['1499378108', '1500000000']);
    expect(grouped.get('GBXXX0000001')![0]!.explicit).toBe(true);
  });

  it('parses search and misc responses', () => {
    expect(parseSearch(search)[0]).toMatchObject({
      id: '1499378108',
      kind: 'song',
      isrc: 'USUG11904206',
    });
    expect(parseCreatedPlaylist(misc.created)).toEqual({ id: 'p.new1', name: 'Road Trip' });
    expect(parseStorefront(misc.storefront)).toBe('it');
    expect(parseSubscription(misc.accountActive)).toBe(true);
    expect(parseSubscription({})).toBeUndefined();
    expect(parseErrorMessage(misc.error403)).toBe('Forbidden');
    expect(extractDeveloperToken(misc.bundleSnippet)).toMatch(/^eyJ0eXAiOiJKV1Q/);
    expect(extractDeveloperToken('nothing here')).toBeUndefined();
  });

  it('builds write bodies', () => {
    const body = JSON.parse(createPlaylistBody('X', undefined, false, ['1', '2'])) as Record<
      string,
      unknown
    >;
    expect(body).toEqual({
      attributes: { name: 'X', description: '', isPublic: false },
      relationships: {
        tracks: {
          data: [
            { id: '1', type: 'songs' },
            { id: '2', type: 'songs' },
          ],
        },
      },
    });
    expect(JSON.parse(addTracksBody(['9']))).toEqual({ data: [{ id: '9', type: 'songs' }] });
  });

  it('throws EndpointChanged on unexpected shapes', () => {
    expect(() => parseLibraryPlaylists({})).toThrow(/unexpected shape/);
    expect(() => parseSearch({})).toThrow(/unexpected shape/);
  });
});
