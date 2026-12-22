import { beforeEach, describe, expect, it } from 'vitest';
import { JobManager } from '@/core/job-manager';
import { jobStore, resetDbForTests } from '@/core/job-store';

/** A file-to-file job needs no service tab, so it can really run here. */
async function fileJob(manager: JobManager) {
  return manager.create({
    name: 'test',
    source: { kind: 'file', fileName: 'x.csv' },
    destination: { kind: 'file', format: 'csv' },
    options: { verifyWrites: true, autoAcceptReview: false },
    playlists: [
      {
        sourceId: 'f',
        name: 'p',
        kind: 'playlist',
        tracks: [{ title: 't', artists: ['a'], ids: {} }],
      },
    ],
  } as Parameters<JobManager['create']>[0]);
}

describe('JobManager', () => {
  beforeEach(async () => {
    await resetDbForTests();
  });

  it('reports a job saved as working but run by nobody as interrupted', async () => {
    const manager = new JobManager();
    const job = await fileJob(manager);
    expect(manager.isInterrupted(job)).toBe(false);
    // What a closed tab leaves behind.
    await jobStore.put({ ...job, status: 'matching' });
    const saved = (await new JobManager().list())[0]!;
    expect(new JobManager().isInterrupted(saved)).toBe(true);
  });

  it('refuses to run a job that another tab is running', async () => {
    const manager = new JobManager();
    const job = await fileJob(manager);
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const otherTab = navigator.locks.request(`syp-job-${job.id}`, () => held);
    await expect(manager.start(job.id)).rejects.toThrow(/another SYP tab/);
    release();
    await otherTab;
    expect((await manager.start(job.id)).status).toBe('done');
  });
});
