import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSleepTimer, sleep } from '@/core/util';
import { workerTimer, type TimerWorker } from '@/rpc/worker-timer';

type Message = { id: number; ms?: number };

/** Records what the page posts; `fire` answers like public/timer-worker.js. */
function fakeWorker() {
  const posted: Message[] = [];
  const worker = { postMessage: (m: Message) => posted.push(m) } as unknown as TimerWorker;
  const fire = (id: number) =>
    worker.onmessage?.call(worker as Worker, { data: id } as MessageEvent<number>);
  return { worker, posted, fire };
}

describe('worker timers', () => {
  afterEach(() => setSleepTimer());

  it('resolves sleep when the worker answers', async () => {
    const { worker, posted, fire } = fakeWorker();
    setSleepTimer(workerTimer(worker));
    const done = vi.fn();
    const p = sleep(1500).then(done);
    expect(posted).toEqual([{ id: 1, ms: 1500 }]);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    fire(1);
    await p;
    expect(done).toHaveBeenCalled();
  });

  it('cancels the worker timer when aborted', async () => {
    const { worker, posted } = fakeWorker();
    setSleepTimer(workerTimer(worker));
    const abort = new AbortController();
    const p = sleep(1500, abort.signal);
    abort.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(posted.at(-1)).toEqual({ id: 1 });
  });

  it('never leaves a job hanging if the worker breaks', async () => {
    const { worker } = fakeWorker();
    const broken = vi.fn();
    setSleepTimer(workerTimer(worker, broken));
    const p = sleep(60_000);
    worker.onerror?.call(worker as Worker, new Event('error') as ErrorEvent);
    await p;
    expect(broken).toHaveBeenCalled();
  });
});
