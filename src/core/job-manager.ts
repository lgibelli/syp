/**
 * App-side registry of jobs: creates them, loads them from IndexedDB, runs
 * them with a JobRunner and keeps runners alive while the app page is open.
 */
import type { JobDestination, JobOptions, JobPlaylistRecord, JobRecord, JobSource } from './job';
import { emptyProgress, isActive, RESUMABLE_STATUSES } from './job';
import { budgetStore, jobStore } from './job-store';
import type { PlaylistKind, ServiceId, Track } from './model';
import { JobRunner } from './orchestrator';
import { loadSettings, type Settings } from './settings';
import { SlidingWindowBudget } from './throttle';
import { nowIso, uuid } from './util';
import { createAdapter } from '@/services/registry';
import { APPLE_LIMITS } from '@/services/apple/endpoints';

export interface NewJobPlaylist {
  sourceId: string;
  name: string;
  description?: string;
  kind: PlaylistKind;
  expectedCount?: number;
  sourceUrl?: string;
  /** Present for file imports; service sources are read by the runner. */
  tracks?: Track[];
}

export interface NewJobInput {
  name: string;
  source: JobSource;
  destination: JobDestination;
  options: JobOptions;
  playlists: NewJobPlaylist[];
}

export class JobManager {
  private runners = new Map<string, JobRunner>();
  private budgets = new Map<ServiceId, SlidingWindowBudget>();
  private listeners = new Set<() => void>();
  private resumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private logs = new Map<string, string[]>();

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  async list(): Promise<JobRecord[]> {
    return jobStore.list();
  }

  async create(input: NewJobInput): Promise<JobRecord> {
    const now = nowIso();
    const job: JobRecord = {
      id: uuid(),
      name: input.name,
      createdAt: now,
      updatedAt: now,
      status: 'created',
      source: input.source,
      destination: input.destination,
      options: input.options,
      progress: emptyProgress(),
      stats: { requests: 0, retries: 0, log: [] },
    };
    job.progress.playlists = input.playlists.length;
    await jobStore.put(job);
    for (const [index, p] of input.playlists.entries()) {
      const rec: JobPlaylistRecord = {
        jobId: job.id,
        index,
        sourceId: p.sourceId,
        name: p.name,
        description: p.description,
        kind: p.kind,
        expectedCount: p.expectedCount ?? p.tracks?.length,
        sourceUrl: p.sourceUrl,
        tracks: p.tracks ?? [],
        readDone: p.tracks !== undefined,
        matches: {},
        matchCursor: 0,
        writeAttempts: {},
        writtenIds: [],
        report: { written: 0, failed: [], skippedExisting: 0 },
      };
      await jobStore.putPlaylist(rec);
    }
    this.notify();
    return job;
  }

  private async budgetFor(
    service: ServiceId,
    settings: Settings,
  ): Promise<SlidingWindowBudget | undefined> {
    if (service !== 'apple') return undefined;
    let b = this.budgets.get(service);
    if (!b) {
      b = new SlidingWindowBudget(settings.apple.hourlyBudget, APPLE_LIMITS.hourMs, {
        stamps: await budgetStore.load(service),
      });
      this.budgets.set(service, b);
    }
    return b;
  }

  private runnerPromises = new Map<string, Promise<JobRunner>>();

  /** One runner per job, even when the wizard and the job view ask at the same time. */
  runner(jobId: string): Promise<JobRunner> {
    const existing = this.runners.get(jobId);
    if (existing) return Promise.resolve(existing);
    let pending = this.runnerPromises.get(jobId);
    if (!pending) {
      pending = this.buildRunner(jobId).finally(() => this.runnerPromises.delete(jobId));
      this.runnerPromises.set(jobId, pending);
    }
    return pending;
  }

  private async buildRunner(jobId: string): Promise<JobRunner> {
    const job = await jobStore.get(jobId);
    if (!job) throw new Error(`Job ${jobId} not found`);
    const playlists = await jobStore.getPlaylists(jobId);
    const settings = await loadSettings();
    const paceFactor = settings.ratePreset === 'gentle' ? 2 : 1;
    const log = (line: string) => {
      const l = this.logs.get(jobId) ?? [];
      l.push(line);
      if (l.length > 500) l.splice(0, l.length - 500);
      this.logs.set(jobId, l);
    };
    const budgets = new Map<ServiceId, SlidingWindowBudget | undefined>();
    for (const s of new Set<ServiceId>([
      ...(job.source.kind === 'service' ? [job.source.service] : []),
      ...(job.destination.kind === 'service' ? [job.destination.service] : []),
    ])) {
      budgets.set(s, await this.budgetFor(s, settings));
    }
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const runner = new JobRunner(job, playlists, {
      settings,
      adapter: (service, signal) =>
        createAdapter(
          service,
          {
            signal,
            log,
            paceFactor,
            budget: budgets.get(service),
            onBudgetUsed: () => {
              clearTimeout(saveTimer);
              saveTimer = setTimeout(
                () => void budgetStore.save(service, budgets.get(service)?.snapshot().stamps ?? []),
                2000,
              );
            },
          },
          settings,
        ),
    });
    runner.on((e) => {
      if (e.type === 'job') this.scheduleAutoResume(e.job);
      this.notify();
    });
    this.runners.set(jobId, runner);
    return runner;
  }

  logFor(jobId: string): string[] {
    return this.logs.get(jobId) ?? [];
  }

  async start(jobId: string): Promise<JobRecord> {
    const runner = await this.runner(jobId);
    // One tab at a time: two runs of the same job would write tracks twice.
    const result = await navigator.locks.request(
      `syp-job-${jobId}`,
      { ifAvailable: true },
      async (lock) => (lock ? runner.run() : undefined),
    );
    if (!result && !runner.isRunning)
      throw new Error('This job is already running in another SYP tab.');
    this.notify();
    return result ?? runner.job;
  }

  async pause(jobId: string): Promise<void> {
    this.runners.get(jobId)?.pause();
  }

  async cancel(jobId: string): Promise<void> {
    const runner = await this.runner(jobId);
    await runner.cancel();
    this.notify();
  }

  async delete(jobId: string): Promise<void> {
    const runner = this.runners.get(jobId);
    if (runner) {
      runner.pause('Deleted');
      this.runners.delete(jobId);
    }
    const t = this.resumeTimers.get(jobId);
    if (t) clearTimeout(t);
    await jobStore.delete(jobId);
    this.notify();
  }

  /**
   * Saved as working, but nothing in this page is running it: the tab that was
   * doing so got closed, or the job is running in another SYP tab.
   */
  isInterrupted(job: JobRecord): boolean {
    return isActive(job.status) && !this.runners.get(job.id)?.isRunning;
  }

  isResumable(job: JobRecord): boolean {
    return RESUMABLE_STATUSES.includes(job.status);
  }

  /** While the app page is open, resume hard-stopped jobs when their time comes. */
  private scheduleAutoResume(job: JobRecord): void {
    const t = this.resumeTimers.get(job.id);
    if (t) {
      clearTimeout(t);
      this.resumeTimers.delete(job.id);
    }
    if (job.status !== 'paused' || !job.pause?.resumeAt || job.pause.code === 'User') return;
    const delay = Math.max(1000, new Date(job.pause.resumeAt).getTime() - Date.now());
    this.resumeTimers.set(
      job.id,
      setTimeout(() => {
        this.resumeTimers.delete(job.id);
        // Another SYP tab may have resumed it first.
        this.start(job.id).catch(() => {});
      }, delay),
    );
  }

  /** Called once when the app page opens: re-arm timers for paused jobs. */
  async restoreTimers(): Promise<void> {
    for (const job of await jobStore.list()) this.scheduleAutoResume(job);
  }
}

export const jobManager = new JobManager();
