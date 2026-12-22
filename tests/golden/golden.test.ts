/**
 * Golden-set gate for the matching engine.
 *
 * Each case is a real source track (from the CC0 spotify_to_ytmusic sample
 * plus hand-picked hard cases) with a candidate pool that contains the right
 * recording and typical distractors: live, karaoke, cover, remix, sped-up,
 * same title by another artist, wrong duration. The gate checks that
 * auto-matches are right at least 97% of the time and that the right answer
 * is auto-matched or offered for review at least 90% of the time.
 *
 * Recorded search fixtures from live services replace the synthetic pools in
 * Phase 0; the thresholds stay.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS } from '@/core/matching';
import type { Candidate, Track } from '@/core/model';
import { profileTrack, rankCandidates } from '@/core/scoring';

interface Case {
  name: string;
  track: Track;
  pool: Candidate[];
  /** id of the correct candidate, or undefined when nothing in the pool is right */
  expected: string | undefined;
}

function distractors(t: Track, i: number): Candidate[] {
  const artist = t.artists[0] ?? 'Unknown';
  const d = t.durationMs ?? 200000;
  return [
    {
      id: `live${i}`,
      title: `${t.title} (Live)`,
      artists: [artist],
      album: `${artist} Live`,
      durationMs: d + 25000,
      kind: 'song',
    },
    {
      id: `karaoke${i}`,
      title: `${t.title} (Karaoke Version)`,
      artists: ['Karaoke Universe'],
      durationMs: d,
      kind: 'song',
    },
    {
      id: `cover${i}`,
      title: t.title,
      artists: ['Vitamin String Quartet'],
      album: `VSQ Performs ${artist}`,
      durationMs: d + 8000,
      kind: 'song',
    },
    {
      id: `remix${i}`,
      title: `${t.title} - Club Remix`,
      artists: [artist, 'DJ Someone'],
      durationMs: d + 90000,
      kind: 'song',
    },
    {
      id: `sped${i}`,
      title: `${t.title} (sped up)`,
      artists: ['sped up nightcore'],
      durationMs: Math.round(d * 0.8),
      kind: 'upload',
    },
    {
      id: `other${i}`,
      title: t.title,
      artists: ['Completely Different Band'],
      durationMs: d - 40000,
      kind: 'song',
    },
    {
      id: `video${i}`,
      title: `${artist} - ${t.title} (Official Video)`,
      artists: [artist],
      durationMs: d + 30000,
      kind: 'video',
    },
  ];
}

function correct(
  t: Track,
  i: number,
  variant: 'exact' | 'remaster' | 'feat' | 'nodur' = 'exact',
): Candidate {
  const base: Candidate = {
    id: `ok${i}`,
    title: t.title,
    artists: t.artists,
    album: t.album,
    durationMs: t.durationMs,
    kind: 'song',
  };
  if (variant === 'remaster')
    return {
      ...base,
      title: `${t.title} - Remastered 2015`,
      album: `${t.album ?? ''} (Remastered)`.trim(),
    };
  if (variant === 'feat')
    return {
      ...base,
      title: `${t.title} (feat. ${t.artists[1] ?? 'Someone'})`,
      artists: t.artists.slice(0, 1),
    };
  if (variant === 'nodur') return { ...base, durationMs: undefined, album: undefined };
  return base;
}

function loadSample(): Track[] {
  const raw = JSON.parse(readFileSync('tests/golden/data/spotify-backup-sample.json', 'utf8')) as {
    playlists: {
      tracks: {
        track: {
          name: string;
          artists: { name: string }[];
          album: { name: string };
          duration_ms: number;
          external_ids?: { isrc?: string };
        };
      }[];
    }[];
  };
  return raw.playlists[0]!.tracks.map((t) => ({
    title: t.track.name,
    artists: t.track.artists.map((a) => a.name),
    album: t.track.album.name,
    durationMs: t.track.duration_ms,
    isrc: t.track.external_ids?.isrc,
    ids: {},
  }));
}

const HARD: Track[] = [
  { title: 'Survival', artists: ['Yes'], album: 'Yes', durationMs: 379000, ids: {} },
  { title: 'Hello', artists: ['Adele'], album: '25', durationMs: 295000, ids: {} },
  {
    title: 'Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio',
    artists: ['Ludwig van Beethoven', 'Berliner Philharmoniker', 'Herbert von Karajan'],
    album: 'Beethoven: Symphonies Nos. 5 & 7',
    durationMs: 436000,
    ids: {},
  },
  { title: 'Dynamite', artists: ['BTS'], album: 'BE', durationMs: 199000, ids: {} },
  { title: '夜に駆ける', artists: ['YOASOBI'], album: 'THE BOOK', durationMs: 261000, ids: {} },
  {
    title: 'Despacito (feat. Daddy Yankee)',
    artists: ['Luis Fonsi', 'Daddy Yankee'],
    album: 'VIDA',
    durationMs: 229000,
    ids: {},
  },
  {
    title: "Don't Stop Me Now - Remastered 2011",
    artists: ['Queen'],
    album: 'Jazz (2011 Remaster)',
    durationMs: 209000,
    ids: {},
  },
  { title: 'One', artists: ['U2'], album: 'Achtung Baby', durationMs: 276000, ids: {} },
  {
    title: 'One',
    artists: ['Metallica'],
    album: '...And Justice for All',
    durationMs: 446000,
    ids: {},
  },
  {
    title: 'Bad Guy',
    artists: ['Billie Eilish'],
    album: 'WHEN WE ALL FALL ASLEEP, WHERE DO WE GO?',
    durationMs: 194000,
    ids: {},
  },
];

function buildCases(): Case[] {
  const tracks = [...loadSample(), ...HARD];
  const variants: ('exact' | 'remaster' | 'feat' | 'nodur')[] = [
    'exact',
    'remaster',
    'feat',
    'nodur',
  ];
  const cases: Case[] = [];
  tracks.forEach((t, i) => {
    const variant = variants[i % variants.length]!;
    const pool = [...distractors(t, i), correct(t, i, variant)].sort(() => (i % 2 ? 1 : -1));
    cases.push({
      name: `${t.artists[0]} - ${t.title} [${variant}]`,
      track: t,
      pool,
      expected: `ok${i}`,
    });
  });
  // Cases where the right recording is absent: a decent engine must not auto-match a distractor.
  tracks.slice(0, 12).forEach((t, i) => {
    cases.push({
      name: `${t.artists[0]} - ${t.title} [absent]`,
      track: t,
      pool: distractors(t, 1000 + i),
      expected: undefined,
    });
  });
  // Same-title trap: "One" by U2 must not match "One" by Metallica.
  const u2 = HARD[7]!;
  const metallica = HARD[8]!;
  cases.push({
    name: 'same title, different artist',
    track: u2,
    pool: [
      correct(metallica, 9000),
      {
        id: 'u2ok',
        title: 'One',
        artists: ['U2'],
        album: 'Achtung Baby',
        durationMs: 276000,
        kind: 'song',
      },
    ],
    expected: 'u2ok',
  });
  return cases;
}

describe('golden set', () => {
  const cases = buildCases();

  it('has a meaningful number of cases', () => {
    expect(cases.length).toBeGreaterThan(50);
  });

  it('meets the precision and recall targets', () => {
    let autoRight = 0;
    let autoWrong = 0;
    let recalled = 0;
    let present = 0;
    const failures: string[] = [];
    for (const c of cases) {
      const ranked = rankCandidates(profileTrack(c.track), c.pool, {
        allowUploads: false,
        allowVideos: true,
      });
      const best = ranked[0];
      const auto = best && best.score >= DEFAULT_THRESHOLDS.auto;
      const review = best && !auto && best.score >= DEFAULT_THRESHOLDS.review;
      if (auto) {
        if (best.candidate.id === c.expected) autoRight++;
        else {
          autoWrong++;
          failures.push(`auto-wrong: ${c.name} → ${best.candidate.id} (${best.score})`);
        }
      }
      if (c.expected) {
        present++;
        const hit =
          (auto && best.candidate.id === c.expected) ||
          (review && ranked.slice(0, 3).some((r) => r.candidate.id === c.expected));
        if (hit) recalled++;
        else
          failures.push(
            `missed: ${c.name} → ${best?.candidate.id ?? 'none'} (${best?.score ?? 0})`,
          );
      }
    }
    const precision = autoRight / Math.max(1, autoRight + autoWrong);
    const recall = recalled / Math.max(1, present);
    expect(failures, failures.join('\n')).toEqual([]);
    expect(precision).toBeGreaterThanOrEqual(0.97);
    expect(recall).toBeGreaterThanOrEqual(0.9);
  });
});
