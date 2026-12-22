import { describe, expect, it } from 'vitest';
import {
  buildQueries,
  cacheKeys,
  matchTrack,
  prefetchIsrcs,
  type MatchDestination,
  type CachedMatch,
} from '@/core/matching';
import type { Candidate, Track } from '@/core/model';

const track: Track = {
  title: 'Hello',
  artists: ['Adele'],
  album: '25',
  durationMs: 295000,
  isrc: 'GBBKS1500212',
  ids: {},
};
const good: Candidate = {
  id: 'ok',
  title: 'Hello',
  artists: ['Adele'],
  album: '25',
  durationMs: 295500,
  kind: 'song',
};
const meh: Candidate = {
  id: 'meh',
  title: 'Hello',
  artists: ['Adele'],
  durationMs: 322000,
  kind: 'song',
};
const bad: Candidate = {
  id: 'bad',
  title: 'Hello',
  artists: ['Lionel Richie'],
  durationMs: 250000,
  kind: 'song',
};

function dest(
  opts: { results?: Candidate[][]; isrc?: Map<string, Candidate[]>; album?: Candidate[] } = {},
): MatchDestination & { calls: string[] } {
  const results = [...(opts.results ?? [])];
  const calls: string[] = [];
  return {
    calls,
    isrcLookup: Boolean(opts.isrc),
    async search(q) {
      calls.push(`search:${q.text}`);
      return results.shift() ?? [];
    },
    findByIsrc: opts.isrc
      ? async (isrcs) => {
          calls.push(`isrc:${isrcs.join(',')}`);
          const m = new Map<string, Candidate[]>();
          for (const i of isrcs) m.set(i, opts.isrc!.get(i) ?? []);
          return m;
        }
      : undefined,
    findAlbum: opts.album
      ? async () => [{ id: 'alb', title: '25', artists: ['Adele'] }]
      : undefined,
    getAlbumTracks: opts.album ? async () => opts.album! : undefined,
  };
}

describe('buildQueries', () => {
  it('starts with artist + clean title', () => {
    const q = buildQueries({
      title: 'Hello (feat. Nobody) - Remastered',
      artists: ['Adele', 'X'],
      album: '25',
      ids: {},
    });
    expect(q[0]).toBe('Adele hello');
    expect(q).toContain('hello 25');
    expect(q.length).toBeLessThanOrEqual(3);
  });

  it('searches remixes and live versions with their full title first', () => {
    const q = buildQueries({
      title: 'Strict Machine (Benny Benassi Sfaction Extended Mix)',
      artists: ['Goldfrapp'],
      album: 'Strict Machine',
      ids: {},
    });
    expect(q[0]).toBe('Goldfrapp Strict Machine (Benny Benassi Sfaction Extended Mix)');
    expect(q[1]).toBe('Goldfrapp strict machine');
  });
});

describe('matchTrack', () => {
  it('uses a native id first', async () => {
    const d = dest();
    const r = await matchTrack(
      { ...track, ids: { ytmusic: 'vid' } },
      { dest: d, destId: 'ytmusic' },
    );
    expect(r.status).toBe('native');
    expect(r.chosen?.id).toBe('vid');
    expect(d.calls).toEqual([]);
  });

  it('uses the cache before the network', async () => {
    const store = new Map<string, CachedMatch>();
    store.set(cacheKeys(track, 'ytmusic')[0]!, {
      candidate: good,
      score: 0.9,
      status: 'auto',
      at: 'x',
    });
    const d = dest();
    const r = await matchTrack(track, {
      dest: d,
      destId: 'ytmusic',
      cache: { get: async (k) => store.get(k), put: async () => {} },
    });
    expect(r.status).toBe('cached');
    expect(d.calls).toEqual([]);
  });

  it('prefers ISRC lookup when the destination supports it', async () => {
    const d = dest({ isrc: new Map([['GBBKS1500212', [good]]]) });
    const r = await matchTrack(track, { dest: d, destId: 'apple' });
    expect(r.status).toBe('isrc');
    expect(r.chosen?.id).toBe('ok');
    expect(d.calls).toEqual(['isrc:GBBKS1500212']);
  });

  it('falls back to text search and stops early on a confident hit', async () => {
    const d = dest({ results: [[bad, good], [meh]] });
    const r = await matchTrack(track, { dest: d, destId: 'ytmusic' });
    expect(r.status).toBe('auto');
    expect(r.chosen?.id).toBe('ok');
    expect(d.calls.length).toBe(1);
  });

  it('marks uncertain matches for review and poor ones unmatched', async () => {
    const r1 = await matchTrack(track, {
      dest: dest({ results: [[meh], [], []] }),
      destId: 'ytmusic',
    });
    expect(r1.status).toBe('review');
    const r2 = await matchTrack(track, {
      dest: dest({ results: [[bad], [], []] }),
      destId: 'ytmusic',
    });
    expect(r2.status).toBe('unmatched');
  });

  it('tries the album-first strategy when still uncertain', async () => {
    const d = dest({ results: [[meh], [], []], album: [good] });
    const r = await matchTrack(track, { dest: d, destId: 'ytmusic' });
    expect(r.status).toBe('auto');
    expect(r.queries.at(-1)).toBe('album:alb');
  });

  it('reports lookup failures as error, not unmatched', async () => {
    const d: MatchDestination = {
      isrcLookup: false,
      search: async () => {
        throw new Error('boom');
      },
    };
    const r = await matchTrack(track, { dest: d, destId: 'ytmusic' });
    expect(r.status).toBe('error');
    expect(r.error).toBe('boom');
  });

  it('stores confident results in the cache', async () => {
    const store = new Map<string, CachedMatch>();
    await matchTrack(track, {
      dest: dest({ results: [[good]] }),
      destId: 'ytmusic',
      cache: {
        get: async (k) => store.get(k),
        put: async (k, v) => {
          store.set(k, v);
        },
      },
    });
    expect(store.size).toBe(2);
  });
});

describe('prefetchIsrcs', () => {
  it('batches lookups', async () => {
    const tracks: Track[] = Array.from({ length: 30 }, (_, i) => ({
      title: `t${i}`,
      artists: ['a'],
      isrc: `US${String(i).padStart(10, '0')}`,
      ids: {},
    }));
    const d = dest({ isrc: new Map() });
    const index = new Map<string, Candidate[]>();
    await prefetchIsrcs(tracks, d, 25, index);
    expect(d.calls.length).toBe(2);
    expect(index.size).toBe(30);
  });
});
