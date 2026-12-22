import { beforeEach, describe, expect, it } from 'vitest';
import { SypError } from '@/core/errors';
import { emptyProgress, type JobPlaylistRecord, type JobRecord } from '@/core/job';
import { jobStore, resetDbForTests } from '@/core/job-store';
import type { TrackQuery } from '@/core/matching';
import type {
  Candidate,
  Playlist,
  PlaylistRef,
  PlaylistSummary,
  Session,
  Track,
} from '@/core/model';
import { JobRunner, chosenId, dropSeenLikes } from '@/core/orchestrator';
import { DEFAULT_SETTINGS } from '@/core/settings';
import type {
  AddResult,
  Capabilities,
  CreatedPlaylist,
  DestinationSnapshot,
  NewPlaylist,
  ReadPage,
  ServiceAdapter,
  ServiceLimits,
} from '@/services/types';

/** An in-memory destination that behaves like a real service, including silent drops. */
class FakeDest implements ServiceAdapter {
  readonly id = 'ytmusic' as const;
  readonly name = 'Fake';
  readonly isrcLookup = false;
  capabilities: Capabilities = {
    readPlaylists: true,
    readLiked: true,
    writePlaylists: true,
    writeLiked: true,
    isrcLookup: false,
    maxAddBatch: 2,
    isrcOnRead: 'no',
  };
  limits: ServiceLimits = { readGapMs: 0, writeGapMs: 0, createGapMs: 0, jitterMs: 0 };
  catalog: Candidate[] = [];
  playlists = new Map<string, { name: string; ids: string[] }>();
  dropOnce = new Set<string>();
  /** The next N snapshots of a non-empty playlist come back empty (stale read). */
  staleReads = 0;
  failCreate?: SypError;
  calls: string[] = [];
  nextId = 1;

  async getSession(): Promise<Session> {
    return { loggedIn: true };
  }
  async *listPlaylists(): AsyncIterable<PlaylistSummary> {}
  async readTracks(ref: PlaylistRef): Promise<ReadPage> {
    const pl = this.playlists.get(ref.id);
    const tracks: Track[] = (pl?.ids ?? []).map((id) => ({
      title: id,
      artists: ['a'],
      ids: { ytmusic: id },
    }));
    return { tracks, next: null, total: tracks.length };
  }
  async search(q: TrackQuery): Promise<Candidate[]> {
    this.calls.push(`search:${q.text}`);
    const title = q.track.title.toLowerCase();
    return this.catalog.filter((c) => c.title.toLowerCase().includes(title.split(' ')[0] ?? ''));
  }
  async createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist> {
    this.calls.push(`create:${p.name}`);
    if (this.failCreate) throw this.failCreate;
    const id = `pl${this.nextId++}`;
    this.playlists.set(id, { name: p.name, ids: [] });
    return { id, name: p.name };
  }
  async addTracks(ref: PlaylistRef, ids: string[]): Promise<AddResult> {
    this.calls.push(`add:${ids.join('+')}`);
    const pl = this.playlists.get(ref.id)!;
    for (const id of ids) {
      if (this.dropOnce.has(id)) {
        this.dropOnce.delete(id);
        continue; // silently dropped, but reported as accepted
      }
      if (!pl.ids.includes(id)) pl.ids.push(id);
    }
    return { accepted: ids, rejected: [] };
  }
  async snapshot(ref: PlaylistRef): Promise<DestinationSnapshot> {
    this.calls.push('snapshot');
    const pl = this.playlists.get(ref.id);
    if (pl?.ids.length && this.staleReads > 0) {
      this.staleReads--;
      return { ids: [], total: 0 };
    }
    return { ids: pl?.ids ?? [], total: pl?.ids.length ?? 0 };
  }
  trackUrl(): string | undefined {
    return undefined;
  }
  playlistUrl(): string | undefined {
    return undefined;
  }
}

function cand(id: string, title: string, artist = 'The Weeknd', durationMs = 200000): Candidate {
  return { id, title, artists: [artist], durationMs, kind: 'song' };
}

const sourceTracks: Track[] = [
  { title: 'Blinding Lights', artists: ['The Weeknd'], durationMs: 200000, ids: {} },
  { title: 'Save Your Tears', artists: ['The Weeknd'], durationMs: 215000, ids: {} },
  { title: 'Obscure Song', artists: ['Nobody'], durationMs: 100000, ids: {} },
  { title: 'Already There', artists: ['X'], ids: { ytmusic: 'native1' } },
];

function makeJob(
  playlists: Playlist[],
  opts: { autoAcceptReview?: boolean; verifyWrites?: boolean } = {},
): { job: JobRecord; records: JobPlaylistRecord[] } {
  const job: JobRecord = {
    id: 'job1',
    name: 'test',
    createdAt: '2026-10-21T00:00:00Z',
    updatedAt: '2026-10-21T00:00:00Z',
    status: 'created',
    source: { kind: 'file', fileName: 'x.syp.json', format: 'syp', playlists },
    destination: {
      kind: 'service',
      service: 'ytmusic',
      mode: 'create',
      nameTemplate: '{name} ({service})',
      privacy: 'PRIVATE',
      likedMode: 'playlist',
    },
    options: {
      autoAcceptReview: opts.autoAcceptReview ?? false,
      allowUploads: false,
      allowVideos: true,
      verifyWrites: opts.verifyWrites ?? true,
      thresholds: { auto: 0.85, review: 0.6 },
    },
    progress: emptyProgress(),
    stats: { requests: 0, retries: 0, log: [] },
  };
  const records: JobPlaylistRecord[] = playlists.map((p, index) => ({
    jobId: job.id,
    index,
    sourceId: `src${index}`,
    name: p.name,
    kind: p.kind,
    tracks: p.tracks,
    readDone: false,
    matches: {},
    matchCursor: 0,
    writeAttempts: {},
    writtenIds: [],
    report: { written: 0, failed: [], skippedExisting: 0 },
  }));
  return { job, records };
}

describe('JobRunner', () => {
  let dest: FakeDest;
  const cache = new Map<string, never>();

  beforeEach(async () => {
    await resetDbForTests();
    dest = new FakeDest();
    dest.catalog = [
      cand('bl1', 'Blinding Lights'),
      cand('bl2', 'Blinding Lights (Live)', 'The Weeknd', 230000),
      cand('syt1', 'Save Your Tears', 'The Weeknd', 215000),
    ];
    cache.clear();
  });

  const deps = () => ({
    adapter: () => dest,
    settings: DEFAULT_SETTINGS,
    cache: { get: async () => undefined, put: async () => {} },
  });

  it('reads again before re-adding when the destination looks stale after a write', async () => {
    const { job, records } = makeJob([
      { name: 'Mix', kind: 'playlist', tracks: sourceTracks.slice(0, 2) },
    ]);
    dest.staleReads = 1;
    const done = await new JobRunner(job, records, deps()).run();
    expect(done.status).toBe('done');
    expect(dest.calls.filter((c) => c.startsWith('add:'))).toEqual(['add:bl1+syt1']);
    expect(records[0]!.writtenIds).toEqual(['bl1', 'syt1']);
  });

  it('does not add tracks twice when resuming after an unconfirmed write', async () => {
    const { job, records } = makeJob([
      { name: 'Mix', kind: 'playlist', tracks: sourceTracks.slice(0, 2) },
    ]);
    // The previous run created the playlist and sent the tracks, then its tab was closed.
    dest.playlists.set('pl9', { name: 'Mix', ids: ['bl1', 'syt1'] });
    records[0]!.dest = { id: 'pl9', name: 'Mix', parts: [] };
    dest.staleReads = 1;
    const done = await new JobRunner(job, records, deps()).run();
    expect(done.status).toBe('done');
    expect(dest.calls.filter((c) => c.startsWith('add:') || c.startsWith('create:'))).toEqual([]);
    expect(records[0]!.report.skippedExisting).toBe(2);
  });

  it('reads, matches, stops for review, then writes with verification and re-queues drops', async () => {
    const { job, records } = makeJob([{ name: 'Mix', kind: 'playlist', tracks: sourceTracks }]);
    // Make the obscure song reviewable: a weak candidate with the same first word.
    dest.catalog.push(cand('obs1', 'Obscure Thing', 'Nobody', 100000));
    dest.dropOnce.add('syt1');
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('review');
    const pl = records[0]!;
    expect(pl.readDone).toBe(true);
    expect(chosenId(pl.matches[0])).toBe('bl1');
    expect(chosenId(pl.matches[1])).toBe('syt1');
    expect(pl.matches[2]!.status).toBe('review');
    expect(pl.matches[3]!.status).toBe('native');

    await runner.applyDecisions([{ playlistIndex: 0, trackIndex: 2, choice: 'skip' }]);
    expect(runner.needsReview()).toBe(false);
    await runner.run();
    expect(job.status).toBe('done');
    expect(pl.dest?.name).toBe('Mix (file)');
    const written = dest.playlists.get(pl.dest!.id)!.ids;
    expect(written).toEqual(['bl1', 'syt1', 'native1']);
    expect(pl.writtenIds.sort()).toEqual(['bl1', 'native1', 'syt1']);
    expect(pl.report.failed).toEqual([]);
    // The dropped id was written twice (once dropped, once re-queued).
    expect(dest.calls.filter((c) => c.includes('syt1')).length).toBe(2);
    expect(runner.unmatchedTracks().map((u) => u.reason)).toEqual(['skipped']);

    const stored = await jobStore.get('job1');
    expect(stored?.status).toBe('done');
    expect(stored?.progress.written).toBe(3);
  });

  it('is idempotent on resume: skips tracks the destination already holds', async () => {
    const { job, records } = makeJob(
      [{ name: 'Mix', kind: 'playlist', tracks: sourceTracks.slice(0, 2) }],
      { autoAcceptReview: true },
    );
    dest.playlists.set('pre', { name: 'Mix (file)', ids: ['bl1'] });
    records[0]!.dest = { id: 'pre', name: 'Mix (file)', parts: [] };
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('done');
    expect(records[0]!.report.skippedExisting).toBe(1);
    expect(dest.playlists.get('pre')!.ids).toEqual(['bl1', 'syt1']);
  });

  it('pauses on hard stops with a resume time and resumes later', async () => {
    const { job, records } = makeJob([
      { name: 'Mix', kind: 'playlist', tracks: sourceTracks.slice(0, 1) },
    ]);
    dest.failCreate = new SypError({ code: 'HardStop', message: 'gated', retryAfterMs: 60_000 });
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('paused');
    expect(job.pause?.code).toBe('HardStop');
    expect(job.pause?.resumeAt).toBeDefined();
    dest.failCreate = undefined;
    await runner.run();
    expect(job.status).toBe('done');
  });

  it('fails cleanly on unexpected endpoint changes', async () => {
    const { job, records } = makeJob([
      { name: 'Mix', kind: 'playlist', tracks: sourceTracks.slice(0, 1) },
    ]);
    dest.failCreate = new SypError({ code: 'EndpointChanged', message: 'shape changed' });
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('failed');
    expect(job.error?.code).toBe('EndpointChanged');
  });

  it('splits playlists that exceed the destination cap', async () => {
    dest.capabilities = { ...dest.capabilities, maxPlaylistSize: 2 };
    const tracks: Track[] = ['bl1', 'syt1', 'native1', 'n2', 'n3'].map((id) => ({
      title: id,
      artists: ['a'],
      ids: { ytmusic: id },
    }));
    const { job, records } = makeJob([{ name: 'Big', kind: 'playlist', tracks }]);
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('done');
    const pl = records[0]!;
    expect(pl.dest?.parts.map((p) => p.name)).toEqual([
      'Big (file) (part 2)',
      'Big (file) (part 3)',
    ]);
    expect(dest.playlists.get(pl.dest!.id)!.ids).toEqual(['bl1', 'syt1']);
    expect(dest.playlists.get(pl.dest!.parts[0]!.id)!.ids).toEqual(['native1', 'n2']);
    expect(dest.playlists.get(pl.dest!.parts[1]!.id)!.ids).toEqual(['n3']);
  });

  it('exports to file without matching', async () => {
    const { job, records } = makeJob([{ name: 'Mix', kind: 'playlist', tracks: sourceTracks }]);
    job.destination = { kind: 'file', format: 'csv' };
    const runner = new JobRunner(job, records, deps());
    await runner.run();
    expect(job.status).toBe('done');
    expect(runner.toPlaylists()[0]!.tracks.length).toBe(4);
    expect(dest.calls).toEqual([]);
  });
});

describe('dropSeenLikes', () => {
  const t = (id?: string): Track => ({
    title: id ?? 'local',
    artists: ['a'],
    ids: id ? { ytmusic: id } : {},
  });

  it('drops likes repeated across and within pages, keeping tracks without an ID', () => {
    const read = [t('a'), t('b')];
    const page = [t('b'), t('c'), t('c'), t(), t()];
    expect(dropSeenLikes(read, page, 'ytmusic').map((x) => x.ids.ytmusic)).toEqual([
      'c',
      undefined,
      undefined,
    ]);
  });
});
