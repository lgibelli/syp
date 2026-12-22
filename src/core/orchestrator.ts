/**
 * The job orchestrator. Runs in the app page (not the service worker) so long
 * jobs survive. Every page read, match batch and write batch is checkpointed
 * to IndexedDB, so closing the tab only pauses the job.
 */
import { describeError, SypError, toSypError } from './errors';
import type { JobPlaylistRecord, JobRecord, JobStatus, PauseInfo } from './job';
import { jobStore, matchCacheStore } from './job-store';
import { matchTrack, prefetchIsrcs, type MatchCacheLike } from './matching';
import type { Candidate, MatchResult, Playlist, PlaylistRef, ServiceId, Track } from './model';
import { SERVICE_NAMES } from './model';
import type { Settings } from './settings';
import { nowIso, sleep, template, truncate, uniqueBy } from './util';
import type { DestinationSnapshot, ServiceAdapter } from '@/services/types';

export type JobEvent =
  | { type: 'job'; job: JobRecord }
  | { type: 'playlist'; playlist: JobPlaylistRecord }
  | { type: 'log'; line: string }
  | { type: 'finished'; job: JobRecord };

export type JobListener = (e: JobEvent) => void;

export interface RunnerDeps {
  /** Adapters are created per run so they share the run's abort signal. */
  adapter: (service: ServiceId, signal: AbortSignal) => ServiceAdapter;
  settings: Settings;
  cache?: MatchCacheLike;
  log?: (line: string) => void;
}

const PAUSE_CODES = new Set([
  'NotLoggedIn',
  'SessionExpired',
  'SubscriptionRequired',
  'PermissionDenied',
  'TabUnavailable',
  'AgentUnavailable',
  'RateLimited',
  'HardStop',
  'Network',
]);
const MATCH_CHECKPOINT_EVERY = 10;
const MAX_CONSECUTIVE_MATCH_ERRORS = 6;
const MAX_WRITE_ATTEMPTS = 3;

/**
 * A like is unique per track, but services can page Liked lists with overlaps
 * (YouTube Music's Liked Music repeats items across and within pages). Returns
 * the tracks of `page` whose native ID has not been seen yet.
 */
export function dropSeenLikes(read: Track[], page: Track[], service: ServiceId): Track[] {
  const seen = new Set<string>();
  for (const t of read) {
    const id = t.ids[service];
    if (id) seen.add(id);
  }
  return page.filter((t) => {
    const id = t.ids[service];
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function chosenId(m: MatchResult | undefined): string | undefined {
  if (!m) return undefined;
  switch (m.status) {
    case 'native':
    case 'cached':
    case 'isrc':
    case 'auto':
    case 'manual':
      return m.chosen?.id;
    default:
      return undefined;
  }
}

export class JobRunner {
  private listeners = new Set<JobListener>();
  private abort = new AbortController();
  private running = false;
  private adapters = new Map<ServiceId, ServiceAdapter>();

  constructor(
    public job: JobRecord,
    public playlists: JobPlaylistRecord[],
    private readonly deps: RunnerDeps,
  ) {}

  get signal(): AbortSignal {
    return this.abort.signal;
  }

  /** True while this page is working on the job (its saved status can outlive a closed tab). */
  get isRunning(): boolean {
    return this.running;
  }

  on(listener: JobListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: JobEvent): void {
    for (const l of this.listeners) l(e);
  }

  private adapter(service: ServiceId): ServiceAdapter {
    let a = this.adapters.get(service);
    if (!a) {
      a = this.deps.adapter(service, this.signal);
      this.adapters.set(service, a);
    }
    return a;
  }

  log(line: string): void {
    const stamped = `${new Date().toISOString().slice(11, 19)} ${line}`;
    this.job.stats.log.push(stamped);
    if (this.job.stats.log.length > 400)
      this.job.stats.log.splice(0, this.job.stats.log.length - 400);
    this.deps.log?.(stamped);
    this.emit({ type: 'log', line: stamped });
  }

  /** Pause from the UI. The current request finishes or aborts; state is checkpointed. */
  pause(reason = 'Paused by you'): void {
    if (!this.running) return;
    this.job.pause = { code: 'User', message: reason, at: nowIso() };
    this.abort.abort();
  }

  async cancel(): Promise<void> {
    this.abort.abort();
    await this.setStatus('cancelled');
  }

  private async setStatus(status: JobStatus): Promise<void> {
    this.job.status = status;
    this.job.updatedAt = nowIso();
    if (status === 'done' || status === 'failed' || status === 'cancelled')
      this.job.stats.finishedAt = nowIso();
    await jobStore.put(this.job);
    this.emit({ type: 'job', job: this.job });
  }

  private async checkpoint(playlist?: JobPlaylistRecord): Promise<void> {
    this.job.updatedAt = nowIso();
    this.recomputeProgress();
    if (playlist) {
      await jobStore.putPlaylist(playlist);
      this.emit({ type: 'playlist', playlist });
    }
    await jobStore.put(this.job);
    this.emit({ type: 'job', job: this.job });
  }

  recomputeProgress(): void {
    const p = this.job.progress;
    p.playlists = this.playlists.length;
    p.playlistsDone = 0;
    p.tracksRead = 0;
    p.matched = 0;
    p.review = 0;
    p.unmatched = 0;
    p.written = 0;
    p.toWrite = 0;
    let total = 0;
    let totalKnown = true;
    for (const pl of this.playlists) {
      p.tracksRead += pl.tracks.length;
      if (pl.expectedCount !== undefined) total += pl.expectedCount;
      else if (pl.readDone) total += pl.tracks.length;
      else totalKnown = false;
      for (const m of Object.values(pl.matches)) {
        if (chosenId(m)) p.matched++;
        else if (m.status === 'review') p.review++;
        else p.unmatched++;
      }
      p.written += pl.writtenIds.length;
      p.toWrite += pl.writeQueue?.length ?? 0;
      if (
        pl.readDone &&
        (this.job.destination.kind === 'file' ||
          (pl.writeQueue !== undefined && pl.writeQueue.length === 0))
      )
        p.playlistsDone++;
    }
    p.tracksTotal = totalKnown ? total : undefined;
    p.etaSeconds = this.estimateEta();
  }

  private estimateEta(): number | undefined {
    const dest = this.job.destination;
    const factor = this.deps.settings.ratePreset === 'gentle' ? 2 : 1;
    let seconds = 0;
    const remainingReads = this.playlists.filter((pl) => !pl.readDone).length;
    if (this.job.source.kind === 'service') {
      const src = this.adapter(this.job.source.service);
      const pages = this.playlists.reduce(
        (s, pl) =>
          s +
          (pl.readDone
            ? 0
            : Math.max(1, Math.ceil(((pl.expectedCount ?? 100) - pl.tracks.length) / 100))),
        0,
      );
      seconds += (pages * (src.limits.readGapMs * factor + src.limits.jitterMs / 2)) / 1000;
    }
    if (dest.kind === 'service') {
      const d = this.adapter(dest.service);
      const unmatched = this.playlists.reduce(
        (s, pl) =>
          s +
          Math.max(
            0,
            (pl.readDone ? pl.tracks.length : (pl.expectedCount ?? pl.tracks.length)) -
              Object.keys(pl.matches).length,
          ),
        0,
      );
      const withIsrc = this.playlists.reduce(
        (s, pl) => s + pl.tracks.slice(pl.matchCursor).filter((t) => t.isrc).length,
        0,
      );
      const isrcRequests = d.capabilities.isrcLookup
        ? Math.ceil(withIsrc / (d.capabilities.isrcBatch ?? 1))
        : 0;
      const textSearches = d.capabilities.isrcLookup
        ? Math.max(0, unmatched - withIsrc) * 1.6
        : unmatched * 1.6;
      const readRequests = isrcRequests + textSearches;
      const writes = this.playlists.reduce(
        (s, pl) => s + (pl.writeQueue?.length ?? (pl.readDone ? 0 : (pl.expectedCount ?? 0))),
        0,
      );
      const writeRequests =
        Math.ceil(writes / d.capabilities.maxAddBatch) * (this.job.options.verifyWrites ? 2 : 1);
      seconds += (readRequests * (d.limits.readGapMs * factor + d.limits.jitterMs / 2)) / 1000;
      seconds += (writeRequests * (d.limits.writeGapMs * factor + d.limits.jitterMs / 2)) / 1000;
      if (d.limits.hourlyBudget) {
        const budgeted = ((readRequests + writeRequests) / d.limits.hourlyBudget) * 3600;
        seconds = Math.max(seconds, budgeted);
      }
    }
    if (remainingReads === 0 && seconds === 0) return undefined;
    return Math.round(seconds);
  }

  /** Run until done, paused, waiting for review, or failed. Safe to call again to resume. */
  async run(): Promise<JobRecord> {
    if (this.running) return this.job;
    this.running = true;
    this.abort = new AbortController();
    this.adapters.clear();
    this.job.pause = undefined;
    this.job.error = undefined;
    this.job.stats.startedAt ??= nowIso();
    try {
      await this.readPhase();
      if (this.job.destination.kind === 'file') {
        await this.setStatus('done');
        this.emit({ type: 'finished', job: this.job });
        return this.job;
      }
      await this.matchPhase();
      if (this.needsReview()) {
        await this.setStatus('review');
        return this.job;
      }
      await this.writePhase();
      await this.setStatus('done');
      this.emit({ type: 'finished', job: this.job });
    } catch (e) {
      await this.handleFailure(e);
    } finally {
      this.running = false;
    }
    return this.job;
  }

  private async handleFailure(e: unknown): Promise<void> {
    const err = toSypError(e);
    if (err.code === 'Cancelled') {
      if (this.job.status === 'cancelled') return;
      this.job.pause ??= { code: 'User', message: 'Paused', at: nowIso() };
      this.log(`paused: ${this.job.pause.message}`);
      await this.setStatus('paused');
      return;
    }
    this.log(`error [${err.code}]: ${truncate(err.message, 200)}`);
    if (PAUSE_CODES.has(err.code)) {
      const pause: PauseInfo = { code: err.code, message: describeError(err), at: nowIso() };
      if (err.retryAfterMs) pause.resumeAt = new Date(Date.now() + err.retryAfterMs).toISOString();
      else if (err.code === 'RateLimited' || err.code === 'Network')
        pause.resumeAt = new Date(Date.now() + 10 * 60_000).toISOString();
      this.job.pause = pause;
      this.job.error = {
        code: err.code,
        message: err.message,
        service: err.service,
        details: err.details,
      };
      await this.setStatus('paused');
      return;
    }
    this.job.error = {
      code: err.code,
      message: err.message,
      service: err.service,
      details: err.details,
    };
    await this.setStatus('failed');
  }

  // ---- read ----------------------------------------------------------------

  private async readPhase(): Promise<void> {
    if (this.playlists.every((p) => p.readDone)) return;
    await this.setStatus('reading');
    const source = this.job.source;
    for (const pl of this.playlists) {
      if (pl.readDone) continue;
      this.signal.throwIfAborted();
      if (source.kind === 'file') {
        pl.readDone = true;
        await this.checkpoint(pl);
        continue;
      }
      const adapter = this.adapter(source.service);
      const ref: PlaylistRef = { service: source.service, id: pl.sourceId, kind: pl.kind };
      this.log(`reading "${pl.name}" from ${SERVICE_NAMES[source.service]}`);
      let cursor = pl.readCursor ?? null;
      let reported: number | undefined;
      let duplicates = 0;
      for (;;) {
        this.signal.throwIfAborted();
        const page = await adapter.readTracks(ref, cursor);
        this.job.stats.requests++;
        const fresh =
          pl.kind === 'liked' ? dropSeenLikes(pl.tracks, page.tracks, source.service) : page.tracks;
        duplicates += page.tracks.length - fresh.length;
        pl.tracks.push(...fresh);
        if (page.total !== undefined) {
          pl.expectedCount = page.total;
          reported ??= page.total;
        }
        cursor = page.next;
        pl.readCursor = cursor;
        if (cursor === null) {
          pl.readDone = true;
          pl.expectedCount = pl.tracks.length;
        }
        await this.checkpoint(pl);
        if (cursor === null) break;
      }
      this.log(`read ${pl.tracks.length} tracks from "${pl.name}"`);
      if (duplicates > 0)
        this.log(`"${pl.name}": skipped ${duplicates} repeated entries returned by the service`);
      if (reported !== undefined && reported > pl.tracks.length)
        this.log(
          `"${pl.name}": ${SERVICE_NAMES[source.service]} reports ${reported} tracks but returned ${pl.tracks.length} songs; the rest were skipped (podcast episodes) or are not listed by the service (often songs no longer available)`,
        );
    }
  }

  // ---- match ---------------------------------------------------------------

  private async matchPhase(): Promise<void> {
    const dest = this.job.destination;
    if (dest.kind !== 'service') return;
    if (this.playlists.every((p) => p.matchCursor >= p.tracks.length)) return;
    await this.setStatus('matching');
    const adapter = this.adapter(dest.service);
    const cache = this.deps.cache ?? matchCacheStore;
    const sameService =
      this.job.source.kind === 'service' && this.job.source.service === dest.service;
    for (const pl of this.playlists) {
      if (pl.matchCursor >= pl.tracks.length) continue;
      this.log(
        `matching "${pl.name}" against ${SERVICE_NAMES[dest.service]} (${pl.tracks.length - pl.matchCursor} to go)`,
      );
      const isrcIndex = new Map<string, Candidate[]>();
      let consecutiveErrors = 0;
      let sinceCheckpoint = 0;
      while (pl.matchCursor < pl.tracks.length) {
        this.signal.throwIfAborted();
        const i = pl.matchCursor;
        const track = pl.tracks[i]!;
        if (adapter.capabilities.isrcLookup && adapter.findByIsrc && !sameService) {
          const window = pl.tracks.slice(i, i + 100).filter((t) => t.isrc && !t.ids[dest.service]);
          if (window.length && window.some((t) => !isrcIndex.has(t.isrc!.toUpperCase()))) {
            await prefetchIsrcs(
              window,
              adapter,
              adapter.capabilities.isrcBatch ?? 1,
              isrcIndex,
              this.signal,
            );
            this.job.stats.requests += Math.ceil(
              window.length / (adapter.capabilities.isrcBatch ?? 1),
            );
          }
        }
        const result = await matchTrack(track, {
          dest: adapter,
          destId: dest.service,
          cache,
          thresholds: this.job.options.thresholds,
          allowUploads: this.job.options.allowUploads,
          allowVideos: this.job.options.allowVideos,
          isrcIndex,
          signal: this.signal,
        });
        this.job.stats.requests += result.queries.length;
        pl.matches[i] = result;
        pl.matchCursor = i + 1;
        if (result.status === 'error') {
          consecutiveErrors++;
          if (consecutiveErrors >= MAX_CONSECUTIVE_MATCH_ERRORS) {
            pl.matchCursor = i + 1 - consecutiveErrors;
            for (let k = pl.matchCursor; k <= i; k++) delete pl.matches[k];
            await this.checkpoint(pl);
            throw new SypError({
              code: 'Network',
              message: `Repeated lookup failures on ${SERVICE_NAMES[dest.service]}: ${result.error ?? 'unknown'}`,
              service: dest.service,
            });
          }
        } else consecutiveErrors = 0;
        if (++sinceCheckpoint >= MATCH_CHECKPOINT_EVERY || pl.matchCursor === pl.tracks.length) {
          sinceCheckpoint = 0;
          await this.checkpoint(pl);
        }
      }
      const counts = this.countMatches(pl);
      this.log(
        `"${pl.name}": ${counts.matched} matched, ${counts.review} to review, ${counts.unmatched} unmatched`,
      );
    }
    if (this.job.options.autoAcceptReview) {
      for (const pl of this.playlists) {
        for (const [k, m] of Object.entries(pl.matches)) {
          if (m.status === 'review' && m.candidates[0])
            pl.matches[Number(k)] = { ...m, status: 'manual', chosen: m.candidates[0].candidate };
        }
        await this.checkpoint(pl);
      }
    }
  }

  countMatches(pl: JobPlaylistRecord): {
    matched: number;
    review: number;
    unmatched: number;
    error: number;
  } {
    const out = { matched: 0, review: 0, unmatched: 0, error: 0 };
    for (const m of Object.values(pl.matches)) {
      if (chosenId(m)) out.matched++;
      else if (m.status === 'review') out.review++;
      else if (m.status === 'error') out.error++;
      else out.unmatched++;
    }
    return out;
  }

  needsReview(): boolean {
    return this.playlists.some((pl) =>
      Object.values(pl.matches).some((m) => m.status === 'review'),
    );
  }

  /** Apply review decisions. `choice` is a candidate id, "skip", or a custom candidate. */
  async applyDecisions(
    decisions: { playlistIndex: number; trackIndex: number; choice: string | 'skip' | Candidate }[],
  ): Promise<void> {
    for (const d of decisions) {
      const pl = this.playlists[d.playlistIndex];
      const m = pl?.matches[d.trackIndex];
      if (!pl || !m) continue;
      if (d.choice === 'skip')
        pl.matches[d.trackIndex] = { ...m, status: 'skipped', chosen: undefined };
      else if (typeof d.choice === 'string') {
        const found = m.candidates.find((c) => c.candidate.id === d.choice)?.candidate;
        if (found) pl.matches[d.trackIndex] = { ...m, status: 'manual', chosen: found };
      } else pl.matches[d.trackIndex] = { ...m, status: 'manual', chosen: d.choice };
    }
    const touched = new Set(decisions.map((d) => d.playlistIndex));
    for (const i of touched) await this.checkpoint(this.playlists[i]);
  }

  /** Re-run lookups for tracks that errored (after a session fix). */
  async retryErrors(): Promise<void> {
    for (const pl of this.playlists) {
      let min: number | undefined;
      for (const [k, m] of Object.entries(pl.matches)) {
        if (m.status === 'error') {
          delete pl.matches[Number(k)];
          min = min === undefined ? Number(k) : Math.min(min, Number(k));
        }
      }
      if (min !== undefined) {
        // Keep later results; only the cursor needs to go back to the first gap.
        pl.matchCursor = min;
        await this.checkpoint(pl);
      }
    }
  }

  // ---- write ---------------------------------------------------------------

  private async writePhase(): Promise<void> {
    const dest = this.job.destination;
    if (dest.kind !== 'service') return;
    const adapter = this.adapter(dest.service);
    await this.setStatus('writing');
    for (const pl of this.playlists) {
      this.signal.throwIfAborted();
      await this.writePlaylist(pl, adapter);
    }
  }

  private destinationName(pl: JobPlaylistRecord): string {
    const dest = this.job.destination;
    const sourceName =
      this.job.source.kind === 'service' ? SERVICE_NAMES[this.job.source.service] : 'file';
    const base = pl.kind === 'liked' ? `Liked from ${sourceName}` : pl.name;
    const tpl = dest.kind === 'service' ? dest.nameTemplate : '{name}';
    return template(tpl, { name: base, service: sourceName }).trim() || base;
  }

  private async writePlaylist(pl: JobPlaylistRecord, adapter: ServiceAdapter): Promise<void> {
    const dest = this.job.destination;
    if (dest.kind !== 'service') return;
    // The ordered list of destination IDs, deduped.
    if (pl.writeQueue === undefined) {
      const ids: string[] = [];
      for (let i = 0; i < pl.tracks.length; i++) {
        const id = chosenId(pl.matches[i]);
        if (id) ids.push(id);
      }
      pl.writeQueue = uniqueBy(ids, (x) => x).filter((id) => !pl.writtenIds.includes(id));
      await this.checkpoint(pl);
    }
    const likeMode =
      pl.kind === 'liked' && dest.likedMode === 'like' && adapter.capabilities.writeLiked;
    // A destination saved by an earlier run may already hold tracks we never confirmed.
    const resumed = pl.dest !== undefined;
    let ref: PlaylistRef;
    if (likeMode) {
      ref = { service: dest.service, id: 'liked', kind: 'liked' };
    } else {
      if (!pl.dest) {
        const target = dest.mode === 'append' ? dest.appendTargets?.[pl.sourceId] : undefined;
        if (target)
          pl.dest = {
            id: target.id,
            name: target.name,
            url: adapter.playlistUrl(target.id),
            parts: [],
          };
        else {
          const name = this.destinationName(pl);
          this.log(`creating "${name}" on ${SERVICE_NAMES[dest.service]}`);
          const created = await adapter.createPlaylist({
            name,
            description: pl.description,
            privacy: dest.privacy,
          });
          this.job.stats.requests++;
          pl.dest = { id: created.id, name: created.name, url: created.url, parts: [] };
        }
        await this.checkpoint(pl);
      }
      ref = { service: dest.service, id: pl.dest.id, kind: 'playlist' };
    }
    if (pl.writeQueue.length === 0) {
      this.log(`"${pl.name}": nothing to write`);
      return;
    }

    // Idempotent: skip what the destination already holds.
    let existing = new Set<string>();
    let existingCount = 0;
    if (!likeMode) {
      let snap = await adapter.snapshot(ref);
      this.job.stats.requests++;
      if (resumed && snap.ids.length === 0) snap = await this.rereadLater(adapter, ref);
      existing = new Set(snap.ids);
      existingCount = snap.total;
      const before = pl.writeQueue.length;
      pl.writeQueue = pl.writeQueue.filter((id) => !existing.has(id));
      if (before !== pl.writeQueue.length) {
        pl.report.skippedExisting += before - pl.writeQueue.length;
        this.log(`"${pl.name}": ${before - pl.writeQueue.length} already in the destination`);
      }
      await this.checkpoint(pl);
    }

    const batchSize = adapter.capabilities.maxAddBatch;
    const maxSize = adapter.capabilities.maxPlaylistSize;
    this.log(`writing ${pl.writeQueue.length} tracks to "${pl.dest?.name ?? 'likes'}"`);
    while (pl.writeQueue.length > 0) {
      this.signal.throwIfAborted();
      // Playlist cap: continue in "(part N)".
      if (!likeMode && maxSize && existingCount >= maxSize && pl.dest) {
        const partNo = pl.dest.parts.length + 2;
        const name = `${this.destinationName(pl)} (part ${partNo})`;
        this.log(`destination is full (${maxSize}); creating "${name}"`);
        const created = await adapter.createPlaylist({
          name,
          description: pl.description,
          privacy: dest.privacy,
        });
        this.job.stats.requests++;
        pl.dest.parts.push({ id: created.id, name: created.name, url: created.url });
        ref = { service: dest.service, id: created.id, kind: 'playlist' };
        existing = new Set();
        existingCount = 0;
        await this.checkpoint(pl);
      }
      const room = !likeMode && maxSize ? Math.max(1, maxSize - existingCount) : batchSize;
      const batch = pl.writeQueue.slice(0, Math.min(batchSize, room));
      const result = await adapter.addTracks(ref, batch);
      this.job.stats.requests++;
      for (const id of result.rejected) {
        pl.report.failed.push(id);
        this.log(`rejected by ${SERVICE_NAMES[dest.service]}: ${id}`);
      }
      let confirmed = result.accepted;
      if (this.job.options.verifyWrites && !likeMode && result.accepted.length > 0) {
        confirmed = await this.verify(adapter, ref, result.accepted, existing, existingCount);
        this.job.stats.requests++;
      }
      for (const id of confirmed) {
        existing.add(id);
        pl.writtenIds.push(id);
      }
      existingCount += confirmed.length;
      pl.report.written = pl.writtenIds.length;
      const confirmedSet = new Set(confirmed);
      const rejected = new Set(result.rejected);
      const missing = batch.filter((id) => !confirmedSet.has(id) && !rejected.has(id));
      const requeue: string[] = [];
      for (const id of missing) {
        const attempts = (pl.writeAttempts[id] ?? 0) + 1;
        pl.writeAttempts[id] = attempts;
        if (attempts >= MAX_WRITE_ATTEMPTS) {
          pl.report.failed.push(id);
          this.log(`gave up on ${id} after ${attempts} attempts`);
        } else requeue.push(id);
      }
      if (missing.length)
        this.log(
          `${missing.length} of ${batch.length} not confirmed by the destination; re-queuing ${requeue.length}`,
        );
      // Re-queued items go first so the destination order stays close to the source.
      pl.writeQueue = [...requeue, ...pl.writeQueue.slice(batch.length)];
      await this.checkpoint(pl);
    }
    this.log(
      `"${pl.name}": ${pl.writtenIds.length} written, ${pl.report.failed.length} failed, ${pl.report.skippedExisting} already present`,
    );
  }

  /**
   * Verify-after-write. Services can answer 200 and silently drop items, so
   * the destination is re-read. A count check is tried first; when it is
   * short, the full contents decide which IDs are missing.
   */
  private async verify(
    adapter: ServiceAdapter,
    ref: PlaylistRef,
    accepted: string[],
    existing: Set<string>,
    existingCount: number,
  ): Promise<string[]> {
    const expected = existingCount + accepted.length;
    let snap = await adapter.snapshot(ref);
    const complete = () => {
      const present = new Set(snap.ids);
      return (
        accepted.every((id) => present.has(id)) || (!snap.ids.length && snap.total >= expected)
      );
    };
    if (!complete()) snap = await this.rereadLater(adapter, ref);
    if (snap.ids.length > 0) {
      const present = new Set(snap.ids);
      return accepted.filter((id) => present.has(id));
    }
    // No IDs available: trust the count.
    if (snap.total >= expected) return accepted;
    const shortBy = expected - snap.total;
    this.log(
      `verification: destination holds ${snap.total}, expected ${expected} (short by ${shortBy}); cannot tell which, re-queuing the batch`,
    );
    void existing;
    return [];
  }

  /**
   * Services can serve a stale playlist for a few seconds after a write (live:
   * YouTube Music listed a new playlist as empty). Re-adding on the strength of
   * that would duplicate tracks, so wait a little and read again first.
   */
  private async rereadLater(
    adapter: ServiceAdapter,
    ref: PlaylistRef,
  ): Promise<DestinationSnapshot> {
    await sleep(adapter.limits.writeGapMs * 2, this.signal);
    this.job.stats.requests++;
    return adapter.snapshot(ref);
  }

  /** Free-text search on the destination, for the review step. */
  async searchDestination(text: string): Promise<Candidate[]> {
    const dest = this.job.destination;
    if (dest.kind !== 'service') return [];
    return this.adapter(dest.service).search({
      text,
      track: { title: text, artists: [], ids: {} },
    });
  }

  // ---- export --------------------------------------------------------------

  /** The playlists as read (for file exports and reports). */
  toPlaylists(): Playlist[] {
    const src = this.job.source;
    return this.playlists.map((pl) => ({
      name: pl.name,
      description: pl.description,
      kind: pl.kind,
      source:
        src.kind === 'service'
          ? { service: src.service, id: pl.sourceId, url: pl.sourceUrl }
          : undefined,
      tracks: pl.tracks,
    }));
  }

  /** Tracks that did not make it, for the unmatched report. */
  unmatchedTracks(): { playlist: string; track: Track; reason: string }[] {
    const out: { playlist: string; track: Track; reason: string }[] = [];
    for (const pl of this.playlists) {
      const failed = new Set(pl.report.failed);
      pl.tracks.forEach((track, i) => {
        const m = pl.matches[i];
        const id = chosenId(m);
        if (!m) return;
        if (!id)
          out.push({
            playlist: pl.name,
            track,
            reason:
              m.status === 'skipped'
                ? 'skipped'
                : m.status === 'error'
                  ? `lookup failed: ${m.error ?? ''}`
                  : m.status === 'review'
                    ? 'not reviewed'
                    : 'no match',
          });
        else if (failed.has(id))
          out.push({ playlist: pl.name, track, reason: 'rejected by the destination' });
      });
    }
    return out;
  }
}
