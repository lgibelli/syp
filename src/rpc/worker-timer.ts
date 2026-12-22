import { setSleepTimer, type StartTimer } from '@/core/util';

/** The part of Worker used here, so tests can pass a fake one. */
export type TimerWorker = Pick<Worker, 'postMessage' | 'onmessage' | 'onerror'>;

/** Timer backed by `public/timer-worker.js`. */
export function workerTimer(worker: TimerWorker, onBroken: () => void = () => {}): StartTimer {
  const pending = new Map<number, () => void>();
  let nextId = 1;
  worker.onmessage = (e: MessageEvent<number>) => {
    const fn = pending.get(e.data);
    pending.delete(e.data);
    fn?.();
  };
  worker.onerror = () => {
    // Nothing must hang if the worker dies: release every waiter.
    onBroken();
    const waiting = [...pending.values()];
    pending.clear();
    for (const fn of waiting) fn();
  };
  return (fn, ms) => {
    const id = nextId++;
    pending.set(id, fn);
    worker.postMessage({ id, ms });
    return () => {
      if (pending.delete(id)) worker.postMessage({ id });
    };
  };
}

/** Keep `sleep` on time while the app tab is hidden. Falls back to page timers. */
export function installWorkerTimers(): void {
  try {
    setSleepTimer(workerTimer(new Worker('/timer-worker.js'), () => setSleepTimer()));
  } catch {
    setSleepTimer();
  }
}
