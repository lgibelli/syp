import { beforeEach, describe, expect, it } from 'vitest';
import { emptyProgress, type JobPlaylistRecord, type JobRecord } from '@/core/job';
import { jobStore, matchCacheStore, resetDbForTests } from '@/core/job-store';

function job(id: string): JobRecord {
  return {
    id,
    name: `job ${id}`,
    createdAt: '2026-10-20T00:00:00Z',
    updatedAt: `2026-10-20T00:00:0${id}Z`,
    status: 'created',
    source: { kind: 'file', fileName: 'x.syp.json', format: 'syp', playlists: [] },
    destination: { kind: 'file', format: 'csv' },
    options: {
      autoAcceptReview: false,
      allowUploads: false,
      allowVideos: true,
      verifyWrites: true,
      thresholds: { auto: 0.85, review: 0.6 },
    },
    progress: emptyProgress(),
    stats: { requests: 0, retries: 0, log: [] },
  };
}

function pl(jobId: string, index: number): JobPlaylistRecord {
  return {
    jobId,
    index,
    sourceId: `s${index}`,
    name: `p${index}`,
    kind: 'playlist',
    tracks: [],
    readDone: false,
    matches: {},
    matchCursor: 0,
    writeAttempts: {},
    writtenIds: [],
    report: { written: 0, failed: [], skippedExisting: 0 },
  };
}

describe('jobStore', () => {
  beforeEach(async () => {
    await resetDbForTests();
  });

  it('stores jobs and playlists and deletes them together', async () => {
    await jobStore.put(job('1'));
    await jobStore.put(job('2'));
    await jobStore.putPlaylist(pl('1', 0));
    await jobStore.putPlaylist(pl('1', 1));
    await jobStore.putPlaylist(pl('2', 0));
    const list = await jobStore.list();
    expect(list.map((j) => j.id)).toEqual(['2', '1']);
    expect((await jobStore.getPlaylists('1')).map((p) => p.index)).toEqual([0, 1]);
    await jobStore.delete('1');
    expect(await jobStore.get('1')).toBeUndefined();
    expect(await jobStore.getPlaylists('1')).toEqual([]);
    expect((await jobStore.getPlaylists('2')).length).toBe(1);
  });

  it('match cache round trip', async () => {
    await matchCacheStore.put('k', {
      candidate: { id: 'x', title: 't', artists: [] },
      score: 0.9,
      status: 'auto',
      at: 'now',
    });
    expect((await matchCacheStore.get('k'))?.candidate.id).toBe('x');
    expect(await matchCacheStore.count()).toBe(1);
    await matchCacheStore.clear();
    expect(await matchCacheStore.get('k')).toBeUndefined();
  });
});
