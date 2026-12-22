import { describe, expect, it } from 'vitest';
import type { Candidate, Track } from '@/core/model';
import { profileTrack, rankCandidates, scoreCandidate } from '@/core/scoring';

const src: Track = {
  title: 'Blinding Lights',
  artists: ['The Weeknd'],
  album: 'After Hours',
  durationMs: 200040,
  isrc: 'USUG11904206',
  explicit: false,
  ids: {},
};

const exact: Candidate = {
  id: 'a',
  title: 'Blinding Lights',
  artists: ['The Weeknd'],
  album: 'After Hours',
  durationMs: 200000,
  kind: 'song',
};
const remix: Candidate = {
  id: 'b',
  title: 'Blinding Lights (Major Lazer Remix)',
  artists: ['The Weeknd', 'Major Lazer'],
  album: 'Blinding Lights (Major Lazer Remix)',
  durationMs: 199000,
  kind: 'song',
};
const live: Candidate = {
  id: 'c',
  title: 'Blinding Lights - Live',
  artists: ['The Weeknd'],
  durationMs: 230000,
  kind: 'song',
};
const karaoke: Candidate = {
  id: 'd',
  title: 'Blinding Lights (Karaoke Version)',
  artists: ['Karaoke Hits'],
  durationMs: 200000,
  kind: 'song',
};
const cover: Candidate = {
  id: 'e',
  title: 'Blinding Lights',
  artists: ['Some Cover Band'],
  durationMs: 201000,
  kind: 'song',
};
const video: Candidate = {
  id: 'f',
  title: 'The Weeknd - Blinding Lights (Official Video)',
  artists: ['The Weeknd'],
  durationMs: 262000,
  kind: 'video',
};
const upload: Candidate = {
  id: 'g',
  title: 'Blinding Lights',
  artists: ['The Weeknd'],
  durationMs: 200000,
  kind: 'upload',
};

describe('scoreCandidate', () => {
  it('scores the exact recording highest', () => {
    const p = profileTrack(src);
    expect(scoreCandidate(p, exact).score).toBeGreaterThanOrEqual(0.95);
    expect(scoreCandidate(p, remix).score).toBeLessThan(0.7);
    expect(scoreCandidate(p, live).score).toBeLessThan(0.65);
    expect(scoreCandidate(p, karaoke).score).toBeLessThan(0.5);
    expect(scoreCandidate(p, cover).score).toBeLessThan(0.85);
  });

  it('ranks the original above a tribute that only wins on duration', () => {
    // Live 2026-12-22, YouTube Music results for a Spotify "Promo 7\" Edit".
    const heaven: Track = {
      title: 'Heaven Is a Place on Earth - Promo 7" Edit',
      artists: ['Belinda Carlisle'],
      album: 'Heaven on Earth (Deluxe Edition)',
      durationMs: 234000,
      ids: {},
    };
    const tribute: Candidate = {
      id: 'tribute',
      title: 'Heaven Is a Place On Earth',
      artists: ['Ameritz Countdown Tributes'],
      album: 'Circle in the Sand (A Tribute to Belinda Carlisle)',
      durationMs: 235000,
      kind: 'song',
    };
    const original: Candidate = {
      id: 'original',
      title: 'Heaven Is a Place on Earth',
      artists: ['Belinda Carlisle'],
      album: 'Heaven on Earth',
      durationMs: 248000,
      kind: 'song',
    };
    const ranked = rankCandidates(profileTrack(heaven), [tribute, original]);
    expect(ranked.map((r) => r.candidate.id)).toEqual(['original', 'tribute']);
    // Order only: the score shown to the user is not altered.
    expect(ranked[1]!.score).toBe(scoreCandidate(profileTrack(heaven), tribute).score);
  });

  it('ranks songs over videos and uploads', () => {
    const ranked = rankCandidates(profileTrack(src), [video, upload, exact], {
      allowUploads: true,
    });
    expect(ranked.map((r) => r.candidate.id)).toEqual(['a', 'g', 'f']);
  });

  it('excludes uploads unless allowed', () => {
    const ranked = rankCandidates(profileTrack(src), [upload]);
    expect(ranked[0]!.score).toBe(0);
  });

  it('ISRC equality is decisive', () => {
    const p = profileTrack(src);
    const weird: Candidate = {
      id: 'h',
      title: 'Luces Cegadoras',
      artists: ['Unknown'],
      isrc: 'USUG11904206',
    };
    expect(scoreCandidate(p, weird).score).toBe(1);
    expect(scoreCandidate(p, weird).breakdown.isrc).toBe(true);
  });

  it('penalizes a big duration delta', () => {
    const p = profileTrack(src);
    const long: Candidate = { ...exact, id: 'i', durationMs: 260000 };
    expect(scoreCandidate(p, long).score).toBeLessThan(scoreCandidate(p, exact).score - 0.15);
  });

  it('is tolerant of missing duration and album', () => {
    const p = profileTrack({ ...src, durationMs: undefined, album: undefined, isrc: undefined });
    const c: Candidate = { id: 'j', title: 'Blinding Lights', artists: ['The Weeknd'] };
    expect(scoreCandidate(p, c).score).toBeGreaterThanOrEqual(0.85);
  });

  it('handles featured artists on either side', () => {
    const s: Track = {
      title: 'Empire State of Mind',
      artists: ['JAY-Z', 'Alicia Keys'],
      durationMs: 276000,
      ids: {},
    };
    const c: Candidate = {
      id: 'k',
      title: 'Empire State of Mind (feat. Alicia Keys)',
      artists: ['JAY-Z'],
      durationMs: 276000,
      kind: 'song',
    };
    expect(scoreCandidate(profileTrack(s), c).score).toBeGreaterThanOrEqual(0.9);
  });

  it('separates a remaster softly', () => {
    const s: Track = {
      title: 'Bohemian Rhapsody - 2011 Remaster',
      artists: ['Queen'],
      durationMs: 354000,
      ids: {},
    };
    const c: Candidate = {
      id: 'l',
      title: 'Bohemian Rhapsody',
      artists: ['Queen'],
      durationMs: 355000,
      kind: 'song',
    };
    expect(scoreCandidate(profileTrack(s), c).score).toBeGreaterThanOrEqual(0.85);
  });
});
