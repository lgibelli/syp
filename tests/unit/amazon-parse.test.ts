import { describe, expect, it } from 'vitest';
import r from '@/services/amazon/fixtures/responses.json';
import {
  gqlErrors,
  parseAppended,
  parseCreated,
  parseLikeSet,
  parseLikedTracks,
  parsePlaylistTracks,
  parsePlaylists,
  parseSearch,
} from '@/services/amazon/parse';

const HOST = 'https://music.amazon.com';

describe('amazon parsers', () => {
  it('parses playlists with cursor pagination', () => {
    const page = parsePlaylists(r.playlists, HOST, null);
    expect(page.items.map((p) => [p.name, p.trackCount, p.owned])).toEqual([
      ['Road Trip', 3, true],
      ['Chill', 0, true],
    ]);
    expect(page.items[0]!.url).toContain('/user-playlists/11111111');
    expect(page.next).toBe('CURSOR2');
    expect(parsePlaylists(r.playlistsLast, HOST, 'CURSOR2').next).toBeUndefined();
  });

  it('parses playlist tracks with seconds to milliseconds and all artists', () => {
    const page = parsePlaylistTracks(r.playlistTracks, null);
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      title: 'Blinding Lights',
      artists: ['The Weeknd'],
      album: 'After Hours',
      durationMs: 200040,
      isrc: 'USUG11904206',
      ids: { amazon: 'B08XYZ1234' },
    });
    expect(page.items[1]!.artists).toEqual(['Ed Sheeran', 'Nobody']);
    expect(page.items[1]!.isrc).toBeUndefined();
    expect(page.next).toBeUndefined();
  });

  it('fails closed on contradictory pagination', () => {
    expect(() => parsePlaylistTracks(r.badPagination, null)).toThrow(/pagination/);
  });

  it('keeps only liked tracks', () => {
    const page = parseLikedTracks(r.liked, null);
    expect(page.items.map((t) => t.title)).toEqual(['Liked One']);
  });

  it('parses search results into candidates', () => {
    const c = parseSearch(r.search, HOST);
    expect(c[0]).toMatchObject({
      id: 'B08XYZ1234',
      isrc: 'USUG11904206',
      kind: 'song',
      durationMs: 200000,
    });
    expect(c[0]!.url).toBe(`${HOST}/tracks/B08XYZ1234`);
  });

  it('parses write responses and errors', () => {
    expect(parseCreated(r.created)).toEqual({ id: 'new-uuid', title: 'Road Trip' });
    expect(parseAppended(r.appended)).toBe(true);
    expect(parseAppended(r.appendFailed)).toBe(false);
    expect(gqlErrors(r.appendFailed)).toEqual({
      messages: ['Track not found'],
      unauthorized: false,
    });
    expect(gqlErrors(r.unauthorized).unauthorized).toBe(true);
    expect(parseLikeSet(r.likeOk)).toBe(true);
  });
});
