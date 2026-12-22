import { useCallback, useEffect, useState } from 'preact/hooks';
import { jobManager } from '@/core/job-manager';
import type { JobRecord } from '@/core/job';
import { loadSettings, onSettingsChange, saveSettings, type Settings } from '@/core/settings';
import { grantedServices } from '@/rpc/permissions';
import type { ServiceId } from '@/core/model';

export interface Route {
  path: string;
  parts: string[];
}

export function useHashRoute(): Route {
  const parse = (): Route => {
    const raw = location.hash.replace(/^#/, '') || '/';
    const path = raw.startsWith('/') ? raw : `/${raw}`;
    return { path, parts: path.split('/').filter(Boolean) };
  };
  const [route, setRoute] = useState<Route>(parse);
  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(path: string): void {
  location.hash = path.startsWith('#') ? path : `#${path}`;
}

export function useSettings(): [Settings | undefined, (patch: Partial<Settings>) => Promise<void>] {
  const [settings, setSettings] = useState<Settings>();
  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChange(setSettings);
  }, []);
  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings(await saveSettings(patch));
  }, []);
  return [settings, update];
}

export function useJobs(): JobRecord[] {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  useEffect(() => {
    let alive = true;
    const refresh = () => void jobManager.list().then((j) => alive && setJobs(j));
    refresh();
    const off = jobManager.subscribe(refresh);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return jobs;
}

export function useGrantedServices(): [ServiceId[], () => void] {
  const [granted, setGranted] = useState<ServiceId[]>([]);
  const refresh = useCallback(() => void grantedServices().then(setGranted), []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return [granted, refresh];
}

export function useAsync<T>(
  fn: () => Promise<T>,
  deps: unknown[],
): { value?: T; error?: string; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ value?: T; error?: string; loading: boolean }>({
    loading: true,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn().then(
      (value) => alive && setState({ value, loading: false }),
      (e: unknown) =>
        alive && setState({ error: e instanceof Error ? e.message : String(e), loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function formatEta(seconds: number | undefined): string {
  if (seconds === undefined) return '';
  if (seconds < 60) return 'under a minute';
  if (seconds < 3600) return `about ${Math.round(seconds / 60)} min`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `about ${h} h${m ? ` ${m} min` : ''}`;
}
