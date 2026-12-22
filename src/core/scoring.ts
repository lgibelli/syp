import type { Candidate, ScoreBreakdown, ScoredCandidate, Track } from './model';
import { artistSet, normalizeIsrc, normalizeTitle } from './normalize';
import { textSimilarity, tokenSubset } from './similarity';

export interface ScoringOptions {
  /** Allow user uploads (YouTube Music UGC) as candidates. */
  allowUploads?: boolean;
  /** Allow official music videos as candidates. */
  allowVideos?: boolean;
}

export const WEIGHTS = { title: 0.45, artists: 0.3, duration: 0.17, album: 0.08 } as const;

/** Precomputed view of the source track, so scoring N candidates is cheap. */
export interface SourceProfile {
  track: Track;
  title: ReturnType<typeof normalizeTitle>;
  artists: string[];
  album?: ReturnType<typeof normalizeTitle>;
  isrc?: string;
}

export function profileTrack(track: Track): SourceProfile {
  const title = normalizeTitle(track.title);
  return {
    track,
    title,
    artists: artistSet(track.artists, title.featured),
    album: track.album ? normalizeTitle(track.album) : undefined,
    isrc: normalizeIsrc(track.isrc),
  };
}

function durationScore(
  a: number | undefined,
  b: number | undefined,
): { score: number; known: boolean; delta: number } {
  if (a === undefined || b === undefined || a <= 0 || b <= 0)
    return { score: 0.6, known: false, delta: 0 };
  const delta = Math.abs(a - b);
  if (delta <= 2000) return { score: 1, known: true, delta };
  if (delta <= 5000) return { score: 0.8, known: true, delta };
  if (delta <= 10000) return { score: 0.45, known: true, delta };
  if (delta <= 20000) return { score: 0.15, known: true, delta };
  return { score: 0, known: true, delta };
}

function artistSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (tokenSubset(a, b) || tokenSubset(b, a)) return 0.95;
  return textSimilarity(a, b);
}

export function artistOverlap(source: readonly string[], candidate: readonly string[]): number {
  if (source.length === 0 || candidate.length === 0) return 0.5;
  if (candidate.some((c) => /^(various artists|varios artistas|unknown artist)$/.test(c)))
    return 0.5;
  const best = (a: string) => Math.max(...candidate.map((c) => artistSimilarity(a, c)));
  const primary = best(source[0]!);
  if (source.length === 1) return primary;
  const rest = source.slice(1).map(best);
  const restAvg = rest.reduce((s, v) => s + v, 0) / rest.length;
  return 0.65 * primary + 0.35 * restAvg;
}

function symmetricDifference(a: readonly string[], b: readonly string[]): string[] {
  const sa = new Set(a);
  const sb = new Set(b);
  return [...a.filter((x) => !sb.has(x)), ...b.filter((x) => !sa.has(x))];
}

export function scoreCandidate(
  src: SourceProfile,
  cand: Candidate,
  opts: ScoringOptions = {},
): ScoredCandidate {
  const ct = normalizeTitle(cand.title);
  const candArtists = artistSet(cand.artists, ct.featured);
  const candIsrc = normalizeIsrc(cand.isrc);

  const title = textSimilarity(src.title.clean, ct.clean);
  const artists = artistOverlap(src.artists, candArtists);
  const dur = durationScore(src.track.durationMs, cand.durationMs);
  const album =
    src.album && cand.album
      ? textSimilarity(src.album.clean, normalizeTitle(cand.album).clean)
      : 0.6;

  // Title similarity is squared so that a merely similar title ("Obscure Song"
  // vs "Obscure Thing") cannot reach the auto threshold on artist and duration alone.
  let score =
    WEIGHTS.title * title * title +
    WEIGHTS.artists * artists +
    WEIGHTS.duration * dur.score +
    WEIGHTS.album * album;

  // Version markers: a marker present on only one side is a strong signal.
  const hardDiff = symmetricDifference(src.title.hard, ct.hard);
  const softDiff = symmetricDifference(src.title.soft, ct.soft);
  let versionPenalty = 1;
  if (hardDiff.length > 0) versionPenalty *= 0.55;
  if (softDiff.length > 0) versionPenalty *= 0.93;
  score *= versionPenalty;

  if (dur.known && dur.delta > 10000) score *= 0.8;

  let explicitPenalty = 1;
  if (
    src.track.explicit !== undefined &&
    cand.explicit !== undefined &&
    src.track.explicit !== cand.explicit
  ) {
    explicitPenalty = 0.97;
  }
  score *= explicitPenalty;

  let kindAdjust = 0;
  if (cand.kind === 'song') kindAdjust = 0.03;
  else if (cand.kind === 'video') kindAdjust = opts.allowVideos === false ? -1 : -0.02;
  else if (cand.kind === 'upload') kindAdjust = opts.allowUploads ? -0.1 : -1;
  score += kindAdjust;

  if (cand.available === false) score *= 0.5;

  const isrcMatch = Boolean(src.isrc && candIsrc && src.isrc === candIsrc);
  if (isrcMatch) score = 1;

  score = Math.max(0, Math.min(1, score));
  const breakdown: ScoreBreakdown = {
    title,
    artists,
    duration: dur.score,
    album,
    versionPenalty,
    explicitPenalty,
    kindAdjust,
    isrc: isrcMatch,
  };
  return { candidate: cand, score: round3(score), breakdown };
}

export function rankCandidates(
  src: SourceProfile,
  cands: readonly Candidate[],
  opts: ScoringOptions = {},
): ScoredCandidate[] {
  const seen = new Set<string>();
  const out: ScoredCandidate[] = [];
  for (const c of cands) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(scoreCandidate(src, c, opts));
  }
  return out.sort((a, b) => rankOf(b) - rankOf(a));
}

/**
 * Sort key only; the score itself is untouched. A cover or tribute can beat the
 * original on duration alone, so a clearly different artist sorts slightly lower.
 */
function rankOf(c: ScoredCandidate): number {
  return c.score - (!c.breakdown.isrc && c.breakdown.artists < 0.5 ? 0.1 : 0);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
