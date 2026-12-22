import { describe, expect, it } from 'vitest';
import albumBrowse from '@/services/ytmusic/fixtures/albumBrowse.json';
import albumSearch from '@/services/ytmusic/fixtures/albumSearch.json';
import continuation from '@/services/ytmusic/fixtures/continuation.json';
import libraryPlaylists from '@/services/ytmusic/fixtures/libraryPlaylists.json';
import playlistBrowse from '@/services/ytmusic/fixtures/playlistBrowse.json';
import search from '@/services/ytmusic/fixtures/search.json';
import writes from '@/services/ytmusic/fixtures/writes.json';
import { sanitizeTitle, stripHtml } from '@/services/ytmusic/endpoints';
import {
  itemToCandidate,
  itemToTrack,
  parseAlbumBrowse,
  parseAlbumSearch,
  parseContinuation,
  parseCreateResponse,
  parseEditResponse,
  parseLibraryPlaylists,
  parsePlaylistBrowse,
  parseSearchItems,
  parseSongRuns,
  signedIn,
} from '@/services/ytmusic/parse';

describe('ytmusic parsers', () => {
  it('parses a playlist browse response', () => {
    const page = parsePlaylistBrowse(playlistBrowse);
    expect(page.title).toBe('Road Trip');
    expect(page.description).toBe('Windows down');
    expect(page.owned).toBe(true);
    expect(page.trackCount).toBe(3);
    expect(page.continuation).toBe('CONT_TOKEN_1');
    expect(page.items.length).toBe(2);
    const first = page.items[0]!;
    expect(first).toMatchObject({
      videoId: '4NRXx6U8ABQ',
      setVideoId: 'set1',
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      durationMs: 202000,
      explicit: true,
      available: true,
      kind: 'song',
    });
    expect(first.album).toEqual({ name: 'After Hours', id: 'MPREb_1' });
    const gone = page.items[1]!;
    expect(gone.available).toBe(false);
    expect(gone.videoId).toBe('gone123');
    expect(gone.durationMs).toBe(241000);
    expect(itemToTrack(first).ids).toEqual({ ytmusic: '4NRXx6U8ABQ' });
  });

  it('tells an invisible playlist from a changed response', () => {
    // Live 2026-12-22: a private playlist read by another session is a 200 with no contents.
    const context = (value: string) => ({
      serviceTrackingParams: [
        {
          service: 'GFEEDBACK',
          params: [
            { key: 'browse_id', value: 'x' },
            { key: 'logged_in', value },
          ],
        },
      ],
    });
    const invisible = { responseContext: context('0'), trackingParams: 't', microformat: {} };
    expect(signedIn(invisible)).toBe(false);
    expect(signedIn({ responseContext: context('1') })).toBe(true);
    expect(signedIn({})).toBeUndefined();
    expect(() => parsePlaylistBrowse(invisible)).toThrowError(
      expect.objectContaining({ code: 'NotFound', details: { signedIn: false } }),
    );
    expect(() => parsePlaylistBrowse({ contents: { newRenderer: {} } })).toThrowError(
      expect.objectContaining({ code: 'EndpointChanged' }),
    );
  });

  it('parses continuations including commandExecutorCommand tokens', () => {
    const page = parseContinuation(continuation);
    expect(page.items.map((i) => i.title)).toEqual(['Shape of You']);
    expect(page.items[0]!.kind).toBe('video');
    expect(page.items[0]!.album?.id).toBe('MPREb_2');
    expect(page.continuation).toBe('CONT_TOKEN_2');
  });

  it('parses the library grid and skips the New playlist tile and Liked Music', () => {
    const lib = parseLibraryPlaylists(libraryPlaylists);
    expect(lib.playlists.map((p) => [p.id, p.name, p.owned, p.trackCount])).toEqual([
      ['PLxyz', 'Road Trip', true, 3],
      ['PLother', "Someone's Mix", false, 1234],
    ]);
    expect(lib.continuation).toBe('GRID_CONT');
  });

  it('parses song search results with video types', () => {
    const items = parseSearchItems(search);
    expect(items.length).toBe(2);
    expect(items[0]).toMatchObject({
      videoId: '4NRXx6U8ABQ',
      artists: ['The Weeknd'],
      durationMs: 202000,
      explicit: true,
      kind: 'song',
    });
    expect(items[0]!.album?.name).toBe('After Hours');
    expect(items[1]).toMatchObject({
      videoId: 'cover1234',
      artists: ['Some Band'],
      kind: 'upload',
      durationMs: 210000,
    });
    const c = itemToCandidate(items[0]!)!;
    expect(c.url).toContain('watch?v=4NRXx6U8ABQ');
  });

  it('parses album search and album browse', () => {
    const albums = parseAlbumSearch(albumSearch);
    expect(albums).toEqual([
      { id: 'MPREb_1', title: 'After Hours', artists: ['The Weeknd'], year: '2020' },
    ]);
    const album = parseAlbumBrowse(albumBrowse);
    expect(album.title).toBe('After Hours');
    expect(album.artists).toEqual(['The Weeknd']);
    expect(album.tracks[0]).toMatchObject({
      videoId: '4NRXx6U8ABQ',
      album: { name: 'After Hours' },
      durationMs: 202000,
      kind: 'song',
    });
  });

  it('classifies subtitle runs', () => {
    const info = parseSongRuns([
      { text: 'Song' },
      { text: ' • ' },
      { text: 'A' },
      { text: ' • ' },
      { text: '2.3M views' },
      { text: ' • ' },
      { text: '1:02:03' },
    ]);
    expect(info.artists).toEqual(['A']);
    expect(info.durationMs).toBe(3723000);
  });

  it('skips artist separators in any UI language (live Liked Music shape)', () => {
    const artist = (text: string) => ({
      text,
      navigationEndpoint: { browseEndpoint: { browseId: `UC${text}` } },
    });
    expect(parseSongRuns([artist('CID'), { text: ' & ' }, artist('Taylr Renee')]).artists).toEqual([
      'CID',
      'Taylr Renee',
    ]);
    expect(
      parseSongRuns([artist('A'), { text: ', ' }, artist('B'), { text: ' e ' }, artist('C')])
        .artists,
    ).toEqual(['A', 'B', 'C']);
    // Unlinked artists (uploads, some features) still count when in entity position.
    expect(
      parseSongRuns([{ text: 'Unlinked' }, { text: ' · ' }, { text: 'Other' }]).artists,
    ).toEqual(['Unlinked', 'Other']);
  });

  it('parses write responses and the creation gate', () => {
    expect(parseCreateResponse(writes.createOk)).toEqual({ ok: true, playlistId: 'PLnew123' });
    expect(parseCreateResponse(writes.createGated)).toMatchObject({ ok: false, gated: true });
    expect(parseCreateResponse(writes.createError)).toMatchObject({
      ok: false,
      gated: false,
      message: 'Something else',
    });
    expect(parseEditResponse(writes.editOk)).toMatchObject({
      succeeded: true,
      added: { '4NRXx6U8ABQ': 'setA' },
    });
    expect(parseEditResponse(writes.editFailed).succeeded).toBe(false);
  });

  it('sanitizes titles and descriptions', () => {
    expect(sanitizeTitle('<Best> Songs')).toBe('Best Songs');
    expect(sanitizeTitle('<>')).toBe('Playlist');
    expect(stripHtml('<b>hi</b> there')).toBe('hi there');
    expect(stripHtml(undefined)).toBeUndefined();
  });
});
