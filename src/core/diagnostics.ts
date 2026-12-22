/**
 * "Check services": read-only probes that tell which step of a service
 * integration fails. The report is the first thing to ask for in bug reports.
 */
import type { SerializedError } from './job';
import { browser } from 'wxt/browser';
import { toSypError } from './errors';
import type { ServiceId } from './model';
import { SERVICE_NAMES } from './model';
import type { Settings } from './settings';
import { hasServicePermission } from '@/rpc/permissions';
import { ensureAgent } from '@/rpc/page-rpc';
import { ensureServiceTab } from '@/rpc/tabs';
import { createAdapter } from '@/services/registry';

export interface DiagnosticStep {
  name: string;
  ok: boolean;
  detail?: string;
  ms: number;
}

export interface ServiceDiagnostics {
  service: ServiceId;
  ok: boolean;
  steps: DiagnosticStep[];
  at: string;
}

const PROBE_QUERY = 'Daft Punk Get Lucky';

async function step(name: string, fn: () => Promise<string | undefined>): Promise<DiagnosticStep> {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { name, ok: true, detail, ms: Date.now() - t0 };
  } catch (e) {
    const err = toSypError(e);
    return { name, ok: false, detail: `${err.code}: ${err.message}`, ms: Date.now() - t0 };
  }
}

export async function checkService(
  service: ServiceId,
  settings: Settings,
  log?: (line: string) => void,
): Promise<ServiceDiagnostics> {
  const steps: DiagnosticStep[] = [];
  const push = async (name: string, fn: () => Promise<string | undefined>): Promise<boolean> => {
    const s = await step(name, fn);
    steps.push(s);
    return s.ok;
  };
  const done = (): ServiceDiagnostics => ({
    service,
    ok: steps.every((s) => s.ok),
    steps,
    at: new Date().toISOString(),
  });

  if (
    !(await push('Permission granted', async () =>
      (await hasServicePermission(service)) ? 'yes' : Promise.reject(new Error('not granted')),
    ))
  )
    return done();
  let tabId = -1;
  if (
    !(await push(
      'Service tab reachable',
      async () => `tab ${(tabId = await ensureServiceTab(service))}`,
    ))
  )
    return done();
  if (!(await push('Page agent installed', async () => (await ensureAgent(tabId, service), 'ok'))))
    return done();
  const adapter = createAdapter(service, { log, paceFactor: 1 }, settings);
  // Reports get pasted into public issues: no account name, ID or playlist names.
  if (
    !(await push('Session', async () => {
      const { loggedIn, details } = await adapter.getSession();
      return JSON.stringify({ loggedIn, details });
    }))
  )
    return done();
  await push('List playlists', async () => {
    let n = 0;
    for await (const _ of adapter.listPlaylists()) if (++n >= 3) break;
    return n >= 3 ? `${n} or more found` : `${n} found`;
  });
  await push('Search', async () => {
    const hits = await adapter.search({
      text: PROBE_QUERY,
      track: { title: 'Get Lucky', artists: ['Daft Punk'], ids: {} },
    });
    return `${hits.length} results${hits[0] ? `, first: ${hits[0].artists.join(', ')} - ${hits[0].title}` : ''}`;
  });
  return done();
}

/**
 * Log lines quote playlist names; keep them out of a report meant to be shared.
 * Greedy on purpose: a name may itself contain quotes. When the text was cut
 * short its last quote may be missing, so everything after the first one goes.
 */
function hideNames(line: string): string {
  const cut = line.includes('…') || (line.match(/"/g)?.length ?? 0) % 2 === 1;
  return line.replace(cut ? /".*$/s : /".*"/s, '"…"');
}

/** Error details that are safe to share. Response bodies are reduced to their field names. */
function describeJobError(error: SerializedError): string[] {
  const d = error.details ?? {};
  const lines = [`- code: ${error.code}`, `- message: ${hideNames(error.message)}`];
  if (error.service) lines.push(`- service: ${error.service}`);
  for (const key of ['label', 'status', 'signedIn', 'op'] as const)
    if (d[key] !== undefined) lines.push(`- ${key}: ${hideNames(String(d[key]))}`);
  if (typeof d.body === 'string') {
    const fields = [...d.body.matchAll(/"([A-Za-z_]\w{0,40})"\s*:/g)].map((m) => m[1]);
    lines.push(`- response fields: ${[...new Set(fields)].join(', ') || 'none'}`);
  }
  return lines;
}

export function formatReport(
  results: ServiceDiagnostics[],
  settings: Settings,
  extraLog: string[] = [],
  jobError?: SerializedError,
): string {
  const manifest = browser.runtime.getManifest();
  const lines: string[] = [];
  lines.push(`SYP ${manifest.version} diagnostics`);
  lines.push(`Date: ${new Date().toISOString()}`);
  lines.push(`Browser: ${navigator.userAgent}`);
  lines.push(
    `Settings: preset=${settings.ratePreset} thresholds=${settings.thresholds.auto}/${settings.thresholds.review} verify=${settings.verifyWrites}`,
  );
  for (const r of results) {
    lines.push('');
    lines.push(`## ${SERVICE_NAMES[r.service]}: ${r.ok ? 'OK' : 'FAILED'} (${r.at})`);
    for (const s of r.steps)
      lines.push(
        `- ${s.ok ? '✓' : '✗'} ${s.name} (${s.ms} ms)` +
          (s.detail ? `: ${s.ok ? s.detail : hideNames(s.detail)}` : ''),
      );
  }
  if (extraLog.length) {
    lines.push('');
    lines.push('## Recent log (local time)');
    lines.push(...extraLog.slice(-60).map(hideNames));
  }
  if (jobError) lines.push('', '## Job error', ...describeJobError(jobError));
  return lines.join('\n');
}
