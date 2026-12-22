import { useState } from 'preact/hooks';
import { checkService, formatReport, type ServiceDiagnostics } from '@/core/diagnostics';
import { SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/core/model';
import { useGrantedServices, useSettings } from './hooks';

export function DiagnosticsView() {
  const [settings] = useSettings();
  const [granted] = useGrantedServices();
  const [results, setResults] = useState<Partial<Record<ServiceId, ServiceDiagnostics>>>({});
  const [busy, setBusy] = useState<ServiceId>();
  const [log, setLog] = useState<string[]>([]);

  const run = async (s: ServiceId) => {
    if (!settings) return;
    setBusy(s);
    try {
      const r = await checkService(s, settings, (line) => setLog((l) => [...l.slice(-199), line]));
      setResults((prev) => ({ ...prev, [s]: r }));
    } finally {
      setBusy(undefined);
    }
  };

  const copy = async () => {
    if (!settings) return;
    await navigator.clipboard.writeText(
      formatReport(
        Object.values(results).filter((r): r is ServiceDiagnostics => Boolean(r)),
        settings,
        log,
      ),
    );
    alert('Report copied to the clipboard.');
  };

  return (
    <div>
      <h1>Check services</h1>
      <p class="muted">
        Read-only probes: session, one playlist listing and one search per service. Run these before
        filing a bug and paste the report into the issue.
      </p>
      <div class="card stack">
        {SERVICE_IDS.map((s) => {
          const r = results[s];
          return (
            <div
              key={s}
              class="stack"
              style="border-bottom:1px solid var(--border);padding-bottom:.6rem"
            >
              <div class="row between">
                <span>
                  <strong>{SERVICE_NAMES[s]}</strong>{' '}
                  {r ? (
                    <span class={`badge ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? 'OK' : 'failed'}</span>
                  ) : null}
                </span>
                <button
                  class="small"
                  disabled={busy !== undefined || !granted.includes(s) || !settings}
                  onClick={() => void run(s)}
                >
                  {busy === s ? 'Checking…' : granted.includes(s) ? 'Check' : 'Not enabled'}
                </button>
              </div>
              {r ? (
                <table>
                  <tbody>
                    {r.steps.map((st) => (
                      <tr key={st.name}>
                        <td style="width:2rem">{st.ok ? '✓' : '✗'}</td>
                        <td>{st.name}</td>
                        <td class="small muted">{st.detail}</td>
                        <td class="small muted" style="width:5rem">
                          {st.ms} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          );
        })}
        <div class="row">
          <button onClick={() => void copy()} disabled={Object.keys(results).length === 0}>
            Copy report
          </button>
        </div>
      </div>
      {log.length ? (
        <div class="card">
          <details>
            <summary>Log</summary>
            <div class="log">{log.join('\n')}</div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
