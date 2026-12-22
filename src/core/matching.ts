import type { Candidate, MatchResult, ScoredCandidate, Track } from './model';
import { metadataKey, normalizeIsrc, normalizeTitle } from './normalize';
import { profileTrack, rankCandidates, type ScoringOptions, type SourceProfile } from './scoring';
import { textSimilarity } from './similarity';

export interface TrackQuery {
  /** Free text, already built by the engine. */
  text: string;
  /** The source track, for adapters that can use structured hints. */
  track: Track;
}

export interface AlbumCandidate {
  id: string;
  title: string;
  artists: string[];
  year?: string;
}

/** What the matching engine needs from a destination adapter. */
export interface MatchDestination {
  readonly isrcLookup: boolean;
  search(q: TrackQuery): Promise<Candidate[]>;
  findByIsrc?(isrcs: string[]): Promise<Map<string, Candidate[]>>;
  /** Album-first strategy (YouTube Music): find the album, then the exact track. */
  findAlbum?(artist: string, album: string): Promise<AlbumCandidate[]>;
  getAlbumTracks?(albumId: string): Promise<Candidate[]>;
}

export interface MatchCacheLike {
  get(key: string): Promise<CachedMatch | undefined>;
  put(key: string, value: CachedMatch): Promise<void>;
}

export interface CachedMatch {
  candidate: Candidate;
  score: number;
  status: 'isrc' | 'auto' | 'manual' | 'native';
  at: string;
}

export interface Thresholds {
  /** At or above: accepted without review. */
  auto: number;
  /** At or above (and below auto): shown for review. Below: unmatched. */
  review: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { auto: 0.85, review: 0.6 };

export interface MatchContext extends ScoringOptions {
  dest: MatchDestination;
  destId: string;
  cache?: MatchCacheLike;
  thresholds?: Thresholds;
  /** ISRC → candidates, prefetched in batches by the orchestrator. */
  isrcIndex?: Map<string, Candidate[]>;
  signal?: AbortSignal;
  /** Maximum text searches per track (default 3). */
  maxQueries?: number;
  /** Skip the known-ID shortcut (used by "re-match" in the review UI). */
  ignoreNative?: boolean;
}

export function cacheKeys(track: Track, destId: string): string[] {
  const keys: string[] = [];
  const isrc = normalizeIsrc(track.isrc);
  if (isrc) keys.push(`${destId}|isrc|${isrc}`);
  keys.push(`${destId}|meta|${metadataKey(track.title, track.artists, track.durationMs)}`);
  return keys;
}

/** Build the ordered list of free-text queries for a track. */
export function buildQueries(track: Track, max = 3): string[] {
  const t = normalizeTitle(track.title);
  const primary = (track.artists[0] ?? '').trim();
  const cleanTitle = t.clean || track.title.trim();
  const out: string[] = [];
  const push = (q: string) => {
    const s = q.replace(/\s+/g, ' ').trim();
    if (s && !out.includes(s)) out.push(s);
  };
  // A different recording (remix, live, acoustic…) is only findable with its
  // version text, which the clean title drops: search the full title first.
  if (t.hard.length > 0) push(`${primary} ${track.title}`);
  if (primary) push(`${primary} ${cleanTitle}`);
  else push(cleanTitle);
  if (track.album) {
    const album = normalizeTitle(track.album).clean;
    if (album && album !== cleanTitle) push(`${cleanTitle} ${album}`);
  }
  const all = track.artists.slice(0, 3).join(' ');
  if (all && all !== primary) push(`${all} ${track.title.replace(/\s*[([{].*?[)\]}]\s*/g, ' ')}`);
  else if (t.featured.length) push(`${primary} ${t.featured[0]} ${cleanTitle}`);
  return out.slice(0, max);
}

function classify(best: ScoredCandidate | undefined, th: Thresholds): MatchResult['status'] {
  if (!best) return 'unmatched';
  if (best.score >= th.auto) return 'auto';
  if (best.score >= th.review) return 'review';
  return 'unmatched';
}

function filterKinds(cands: Candidate[], ctx: ScoringOptions): Candidate[] {
  return cands.filter((c) => {
    if (c.kind === 'upload' && !ctx.allowUploads) return false;
    if (c.kind === 'video' && ctx.allowVideos === false) return false;
    return true;
  });
}

/**
 * Match one source track against a destination service.
 *
 * Order: native ID → cache → ISRC → text search (early stop at auto) →
 * album-first (when available and still uncertain) → classify.
 */
export async function matchTrack(track: Track, ctx: MatchContext): Promise<MatchResult> {
  const th = ctx.thresholds ?? DEFAULT_THRESHOLDS;
  const queries: string[] = [];
  const src = profileTrack(track);

  if (!ctx.ignoreNative) {
    const native = track.ids[ctx.destId as keyof typeof track.ids];
    if (native) {
      const candidate: Candidate = {
        id: native,
        title: track.title,
        artists: track.artists,
        album: track.album,
        durationMs: track.durationMs,
        isrc: track.isrc,
      };
      return {
        status: 'native',
        chosen: candidate,
        score: 1,
        candidates: [{ candidate, score: 1, breakdown: blankBreakdown(true) }],
        queries,
      };
    }
  }

  if (ctx.cache) {
    for (const key of cacheKeys(track, ctx.destId)) {
      const hit = await ctx.cache.get(key);
      if (hit) {
        return {
          status: 'cached',
          chosen: hit.candidate,
          score: hit.score,
          candidates: [
            {
              candidate: hit.candidate,
              score: hit.score,
              breakdown: blankBreakdown(hit.status === 'isrc'),
            },
          ],
          queries,
        };
      }
    }
  }

  let pool: Candidate[] = [];
  const addAll = (cs: Candidate[]) => {
    pool = pool.concat(filterKinds(cs, ctx));
  };

  // ISRC
  if (src.isrc && ctx.dest.isrcLookup) {
    let hits = ctx.isrcIndex?.get(src.isrc);
    if (hits === undefined && ctx.dest.findByIsrc) {
      try {
        const map = await ctx.dest.findByIsrc([src.isrc]);
        hits = map.get(src.isrc) ?? [];
        ctx.isrcIndex?.set(src.isrc, hits);
      } catch (e) {
        return errorResult(e, queries);
      }
    }
    if (hits && hits.length > 0) {
      const ranked = rankCandidates(
        src,
        hits.map((h) => ({ ...h, isrc: h.isrc ?? src.isrc })),
        ctx,
      );
      const best = ranked[0];
      if (best) {
        const result: MatchResult = {
          status: 'isrc',
          chosen: best.candidate,
          score: best.score,
          candidates: ranked,
          queries,
        };
        await remember(ctx, track, result);
        return result;
      }
    }
  }

  // Text search
  let ranked: ScoredCandidate[] = [];
  try {
    for (const q of buildQueries(track, ctx.maxQueries ?? 3)) {
      ctx.signal?.throwIfAborted();
      queries.push(q);
      addAll(await ctx.dest.search({ text: q, track }));
      ranked = rankCandidates(src, pool, ctx);
      if (ranked[0] && ranked[0].score >= th.auto) break;
    }

    // Album-first fallback
    if (
      (ranked[0]?.score ?? 0) < th.auto &&
      track.album &&
      ctx.dest.findAlbum &&
      ctx.dest.getAlbumTracks
    ) {
      const albumHit = await findBestAlbum(src, ctx.dest);
      if (albumHit) {
        queries.push(`album:${albumHit.id}`);
        addAll(await ctx.dest.getAlbumTracks(albumHit.id));
        ranked = rankCandidates(src, pool, ctx);
      }
    }
  } catch (e) {
    return errorResult(e, queries);
  }

  const best = ranked[0];
  let status = classify(best, th);
  // The order favours the original artist; never drop a track because of it.
  if (status === 'unmatched' && ranked.some((r) => r.score >= th.review)) status = 'review';
  const result: MatchResult = {
    status,
    chosen: status === 'auto' ? best?.candidate : undefined,
    score: best?.score,
    candidates: ranked.slice(0, 5),
    queries,
  };
  if (status === 'auto') await remember(ctx, track, result);
  return result;
}

async function findBestAlbum(
  src: SourceProfile,
  dest: MatchDestination,
): Promise<AlbumCandidate | undefined> {
  if (!dest.findAlbum || !src.album) return undefined;
  const primary = src.track.artists[0] ?? '';
  const albums = await dest.findAlbum(primary, src.track.album ?? '');
  let best: { album: AlbumCandidate; score: number } | undefined;
  for (const a of albums) {
    const titleSim = textSimilarity(src.album.clean, normalizeTitle(a.title).clean);
    const artistSim = a.artists.length
      ? Math.max(
          ...a.artists.map((x) => textSimilarity(normalizeTitle(x).clean, src.artists[0] ?? '')),
        )
      : 0.5;
    const score = 0.7 * titleSim + 0.3 * artistSim;
    if (score >= 0.8 && (!best || score > best.score)) best = { album: a, score };
  }
  return best?.album;
}

async function remember(ctx: MatchContext, track: Track, result: MatchResult): Promise<void> {
  if (!ctx.cache || !result.chosen || result.score === undefined) return;
  if (result.status !== 'auto' && result.status !== 'isrc') return;
  const value: CachedMatch = {
    candidate: result.chosen,
    score: result.score,
    status: result.status,
    at: new Date().toISOString(),
  };
  for (const key of cacheKeys(track, ctx.destId)) await ctx.cache.put(key, value);
}

function errorResult(e: unknown, queries: string[]): MatchResult {
  if (e instanceof DOMException && e.name === 'AbortError') throw e;
  const message = e instanceof Error ? e.message : String(e);
  return { status: 'error', candidates: [], queries, error: message };
}

function blankBreakdown(isrc: boolean) {
  return {
    title: 1,
    artists: 1,
    duration: 1,
    album: 1,
    versionPenalty: 1,
    explicitPenalty: 1,
    kindAdjust: 0,
    isrc,
  };
}

/** Batch-prefetch ISRC lookups (Apple takes 25 per request). */
export async function prefetchIsrcs(
  tracks: readonly Track[],
  dest: MatchDestination,
  batchSize: number,
  index: Map<string, Candidate[]>,
  signal?: AbortSignal,
): Promise<void> {
  if (!dest.isrcLookup || !dest.findByIsrc) return;
  const wanted = Array.from(
    new Set(
      tracks
        .map((t) => normalizeIsrc(t.isrc))
        .filter((x): x is string => Boolean(x) && !index.has(x as string)),
    ),
  );
  for (let i = 0; i < wanted.length; i += batchSize) {
    signal?.throwIfAborted();
    const batch = wanted.slice(i, i + batchSize);
    const map = await dest.findByIsrc(batch);
    for (const isrc of batch) index.set(isrc, map.get(isrc) ?? []);
  }
}
