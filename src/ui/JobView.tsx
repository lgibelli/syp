import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { formatReport } from '@/core/diagnostics';
import { describeStatus, isActive, type JobPlaylistRecord } from '@/core/job';
import { jobManager } from '@/core/job-manager';
import {
  formatDuration,
  SERVICE_NAMES,
  type Candidate,
  type MatchResult,
  type Track,
} from '@/core/model';
import { chosenId, type JobRunner } from '@/core/orchestrator';
import { loadSettings } from '@/core/settings';
import { exportCsv } from '@/io/csv';
import { downloadText, exportFileName } from '@/io/file';
import { unmatchedCsv } from '@/io/report';
import { serializeSyp } from '@/io/syp-json';
import { openServiceTab } from '@/rpc/tabs';
import { formatEta } from './hooks';

const STATUS_CLASS: Record<string, string> = {
  done: 'ok',
  failed: 'bad',
  paused: 'warn',
  review: 'warn',
  cancelled: 'muted',
};

export function JobView({ id }: { id: string }) {
  const [runner, setRunner] = useState<JobRunner>();
  const [error, setError] = useState<string>();
  const [, setTick] = useState(0);
  const [showLog, setShowLog] = useState(false);
  const [startError, setStartError] = useState<string>();

  useEffect(() => {
    let off: (() => void) | undefined;
    jobManager
      .runner(id)
      .then((r) => {
        setRunner(r);
        off = r.on(() => setTick((t) => t + 1));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    const offManager = jobManager.subscribe(() => setTick((t) => t + 1));
    return () => {
      off?.();
      offManager();
    };
  }, [id]);

  if (error) return <div class="banner bad">{error}</div>;
  if (!runner) return <p class="muted">Loading…</p>;

  const job = runner.job;
  const p = job.progress;
  const interrupted = jobManager.isInterrupted(job);
  const active = isActive(job.status) && !interrupted;
  const dest = job.destination;
  const unmatched = runner.unmatchedTracks();

  const progressPct = (() => {
    if (job.status === 'done') return 100;
    if (job.status === 'reading')
      return p.tracksTotal
        ? Math.min(99, (p.tracksRead / p.tracksTotal) * (dest.kind === 'file' ? 100 : 40))
        : 5;
    const matchedAll = p.matched + p.review + p.unmatched;
    if (job.status === 'matching')
      return 40 + (p.tracksRead ? (matchedAll / p.tracksRead) * 40 : 0);
    if (job.status === 'review') return 80;
    if (job.status === 'writing')
      return 80 + (p.written + p.toWrite ? (p.written / (p.written + p.toWrite)) * 20 : 0);
    return 0;
  })();

  const start = () => {
    setStartError(undefined);
    jobManager
      .start(job.id)
      .catch((e: unknown) => setStartError(e instanceof Error ? e.message : String(e)));
  };

  const downloadExport = () => {
    if (dest.kind !== 'file') return;
    const playlists = runner.toPlaylists();
    const base = playlists.length === 1 ? playlists[0]!.name : 'playlists';
    if (dest.format === 'syp')
      downloadText(
        exportFileName(base, 'syp.json'),
        serializeSyp(playlists, `SYP ${browser.runtime.getManifest().version}`),
        'application/json',
      );
    else downloadText(exportFileName(base, 'csv'), exportCsv(playlists), 'text/csv');
  };

  const copyDiagnostics = async () => {
    const settings = await loadSettings();
    const text = formatReport([], settings, [...jobManager.logFor(job.id), ...job.stats.log]);
    const extra = job.error ? `\n## Job error\n${JSON.stringify(job.error, null, 2)}` : '';
    await navigator.clipboard.writeText(text + extra);
    alert('Diagnostics copied to the clipboard. Paste them into a GitHub issue.');
  };

  return (
    <div>
      <div class="row between">
        <h1>{job.name}</h1>
        <span class={`badge ${interrupted ? 'warn' : (STATUS_CLASS[job.status] ?? '')}`}>
          {interrupted ? 'Interrupted' : describeStatus(job.status)}
        </span>
      </div>

      {interrupted ? (
        <div class="banner warn">
          This job stopped when its SYP tab was closed or reloaded. Resume it to continue where it
          left off; tracks already copied are not added again.
        </div>
      ) : null}
      {startError ? <div class="banner bad">{startError}</div> : null}

      {job.pause ? (
        <div class={`banner ${job.pause.code === 'User' ? 'info' : 'warn'} row between`}>
          <span>
            {job.pause.message}
            {job.pause.resumeAt && job.status === 'paused' ? (
              <span class="muted">
                {' '}
                · will retry {new Date(job.pause.resumeAt).toLocaleTimeString()}
              </span>
            ) : null}
          </span>
          {job.pause.code === 'NotLoggedIn' || job.pause.code === 'SessionExpired' ? (
            <button
              onClick={() =>
                void openServiceTab(
                  job.error?.service ?? (dest.kind === 'service' ? dest.service : 'spotify'),
                  true,
                )
              }
            >
              Open{' '}
              {
                SERVICE_NAMES[
                  job.error?.service ?? (dest.kind === 'service' ? dest.service : 'spotify')
                ]
              }
            </button>
          ) : null}
        </div>
      ) : null}
      {job.status === 'failed' && job.error ? (
        <div class="banner bad">
          <div class="row between">
            <span>
              {job.error.code === 'EndpointChanged' ? (
                <strong>{SERVICE_NAMES[job.error.service ?? 'spotify']} may have changed. </strong>
              ) : null}
              {job.error.message}
            </span>
            <button onClick={() => void copyDiagnostics()}>Copy diagnostics</button>
          </div>
          {job.error.code === 'EndpointChanged' ? (
            <p class="small muted" style="margin:.4rem 0 0">
              Check for an SYP update, run "Check services", and attach the diagnostics to a bug
              report if it persists.
            </p>
          ) : null}
        </div>
      ) : null}

      <div class="card stack">
        <div class="progress">
          <div style={`width:${progressPct}%`} />
        </div>
        <div class="row between">
          <span class="small muted">
            {p.tracksRead}
            {p.tracksTotal ? ` / ${p.tracksTotal}` : ''} read · {p.matched} matched · {p.review} to
            review · {p.unmatched} unmatched · {p.written} written
            {p.toWrite ? ` · ${p.toWrite} to write` : ''}
            {active && p.etaSeconds ? ` · ETA ${formatEta(p.etaSeconds)}` : ''}
            {' · '}
            {job.stats.requests} requests
          </span>
          <span class="row">
            {active ? (
              <button onClick={() => void jobManager.pause(job.id)}>Pause</button>
            ) : jobManager.isResumable(job) &&
              !(job.status === 'review' && runner.needsReview()) ? (
              <button class="primary" onClick={start}>
                {job.status === 'created'
                  ? 'Start'
                  : job.status === 'review'
                    ? 'Continue'
                    : 'Resume'}
              </button>
            ) : null}
            {job.status !== 'done' && job.status !== 'cancelled' ? (
              <button
                class="danger"
                onClick={() => {
                  if (confirm('Cancel this job?')) void jobManager.cancel(job.id);
                }}
              >
                Cancel
              </button>
            ) : null}
            {job.status === 'done' && dest.kind === 'file' ? (
              <button class="primary" onClick={downloadExport}>
                Download {dest.format === 'syp' ? 'SYP JSON' : 'CSV'}
              </button>
            ) : null}
            {unmatched.length > 0 && !active ? (
              <button
                onClick={() =>
                  downloadText(
                    exportFileName(`${job.name}-unmatched`, 'csv'),
                    unmatchedCsv(unmatched),
                    'text/csv',
                  )
                }
              >
                Unmatched CSV ({unmatched.length})
              </button>
            ) : null}
          </span>
        </div>
      </div>

      {job.status === 'review' && runner.needsReview() ? (
        <ReviewPanel runner={runner} onDone={start} />
      ) : null}

      <div class="card">
        <h2>Playlists</h2>
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Read</th>
              {dest.kind === 'service' ? (
                <>
                  <th>Matched</th>
                  <th>Review</th>
                  <th>Unmatched</th>
                  <th>Written</th>
                  <th>Destination</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {runner.playlists.map((pl) => {
              const c = runner.countMatches(pl);
              return (
                <tr key={pl.index}>
                  <td>
                    {pl.sourceUrl ? (
                      <a href={pl.sourceUrl} target="_blank" rel="noreferrer">
                        {pl.name}
                      </a>
                    ) : (
                      pl.name
                    )}
                  </td>
                  <td>
                    {pl.tracks.length}
                    {pl.expectedCount !== undefined && !pl.readDone ? ` / ${pl.expectedCount}` : ''}
                  </td>
                  {dest.kind === 'service' ? (
                    <>
                      <td>{c.matched}</td>
                      <td>{c.review}</td>
                      <td>{c.unmatched + c.error}</td>
                      <td>
                        {pl.writtenIds.length}
                        {pl.report.failed.length ? (
                          <span class="badge bad"> {pl.report.failed.length} failed</span>
                        ) : null}
                        {pl.report.skippedExisting ? (
                          <span class="badge muted"> {pl.report.skippedExisting} existing</span>
                        ) : null}
                      </td>
                      <td>
                        {pl.dest ? (
                          <>
                            {pl.dest.url ? (
                              <a href={pl.dest.url} target="_blank" rel="noreferrer">
                                {pl.dest.name}
                              </a>
                            ) : (
                              pl.dest.name
                            )}
                            {pl.dest.parts.map((part) => (
                              <span key={part.id}>
                                {', '}
                                {part.url ? (
                                  <a href={part.url} target="_blank" rel="noreferrer">
                                    {part.name}
                                  </a>
                                ) : (
                                  part.name
                                )}
                              </span>
                            ))}
                          </>
                        ) : (
                          <span class="muted">–</span>
                        )}
                      </td>
                    </>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div class="card">
        <details open={showLog} onToggle={(e) => setShowLog(e.currentTarget.open)}>
          <summary>Log ({job.stats.log.length})</summary>
          <div class="log">{job.stats.log.slice(-200).join('\n')}</div>
        </details>
      </div>
    </div>
  );
}

interface ReviewItem {
  playlistIndex: number;
  trackIndex: number;
  playlist: JobPlaylistRecord;
  track: Track;
  match: MatchResult;
}

function ReviewPanel({ runner, onDone }: { runner: JobRunner; onDone: () => void }) {
  const [, setTick] = useState(0);
  const [searching, setSearching] = useState<string>();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const dest = runner.job.destination;
  const destName = dest.kind === 'service' ? SERVICE_NAMES[dest.service] : '';

  const items: ReviewItem[] = [];
  runner.playlists.forEach((pl) => {
    for (const [k, m] of Object.entries(pl.matches)) {
      if (m.status === 'review')
        items.push({
          playlistIndex: pl.index,
          trackIndex: Number(k),
          playlist: pl,
          track: pl.tracks[Number(k)]!,
          match: m,
        });
    }
  });
  const shown = items.slice(0, 50);

  const decide = async (it: ReviewItem, choice: string | 'skip' | Candidate) => {
    await runner.applyDecisions([
      { playlistIndex: it.playlistIndex, trackIndex: it.trackIndex, choice },
    ]);
    setSearching(undefined);
    setTick((t) => t + 1);
  };

  const bulk = async (choice: 'best' | 'skip') => {
    setBusy(true);
    await runner.applyDecisions(
      items.map((it) => ({
        playlistIndex: it.playlistIndex,
        trackIndex: it.trackIndex,
        choice: choice === 'skip' ? 'skip' : (it.match.candidates[0]?.candidate.id ?? 'skip'),
      })),
    );
    setBusy(false);
    setTick((t) => t + 1);
  };

  const search = async () => {
    setBusy(true);
    try {
      setResults(await runner.searchDestination(query));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="card stack">
      <div class="row between">
        <h2>
          Review {items.length} uncertain match{items.length === 1 ? '' : 'es'}
        </h2>
        <span class="row">
          <button class="small" disabled={busy} onClick={() => void bulk('best')}>
            Accept best for all
          </button>
          <button class="small" disabled={busy} onClick={() => void bulk('skip')}>
            Skip all
          </button>
          <button class="primary" disabled={items.length > 0} onClick={onDone}>
            Continue
          </button>
        </span>
      </div>
      {shown.map((it) => {
        const key = `${it.playlistIndex}:${it.trackIndex}`;
        return (
          <div key={key} class="stack" style="border-top:1px solid var(--border);padding-top:.6rem">
            <div class="row between">
              <div>
                <strong>{it.track.title}</strong>{' '}
                <span class="muted">· {it.track.artists.join(', ')}</span>
                {it.track.album ? <span class="muted"> · {it.track.album}</span> : null}
                <span class="muted"> · {formatDuration(it.track.durationMs)}</span>
                <span class="small muted"> · in "{it.playlist.name}"</span>
              </div>
              <span class="row">
                <button class="small" onClick={() => void decide(it, 'skip')}>
                  Skip
                </button>
                <button
                  class="small"
                  onClick={() => {
                    setSearching(key);
                    setQuery(`${it.track.artists[0] ?? ''} ${it.track.title}`.trim());
                    setResults([]);
                  }}
                >
                  Search {destName}…
                </button>
              </span>
            </div>
            <div class="candidates">
              {it.match.candidates.slice(0, 3).map((c, i) => (
                <div key={c.candidate.id} class={`candidate${i === 0 ? ' best' : ''}`}>
                  <div>
                    <strong>{c.candidate.title}</strong>
                  </div>
                  <div class="small muted">{c.candidate.artists.join(', ') || '–'}</div>
                  <div class="small muted">
                    {c.candidate.album ?? '–'} · {formatDuration(c.candidate.durationMs)}
                    {c.candidate.kind && c.candidate.kind !== 'song'
                      ? ` · ${c.candidate.kind}`
                      : ''}
                  </div>
                  <div class="row between">
                    <span class="badge">{Math.round(c.score * 100)}%</span>
                    <span class="row">
                      {c.candidate.url ? (
                        <a class="small" href={c.candidate.url} target="_blank" rel="noreferrer">
                          open
                        </a>
                      ) : null}
                      <button class="small primary" onClick={() => void decide(it, c.candidate.id)}>
                        Use
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
            {searching === key ? (
              <div class="stack">
                <div class="row">
                  <input
                    type="search"
                    value={query}
                    onInput={(e) => setQuery(e.currentTarget.value)}
                    style="flex:1"
                  />
                  <button disabled={busy} onClick={() => void search()}>
                    Search
                  </button>
                </div>
                {results.length ? (
                  <div class="candidates">
                    {results.slice(0, 6).map((c) => (
                      <div key={c.id} class="candidate">
                        <strong>{c.title}</strong>
                        <div class="small muted">
                          {c.artists.join(', ')} · {c.album ?? '–'} · {formatDuration(c.durationMs)}
                        </div>
                        <button class="small primary" onClick={() => void decide(it, c)}>
                          Use
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {items.length > shown.length ? (
        <p class="muted small">
          Showing the first {shown.length}; more will appear as you resolve these.
        </p>
      ) : null}
      {items.length === 0 ? <p class="muted">All resolved. Press Continue to write.</p> : null}
      <span class="small muted">
        {runner.playlists.reduce(
          (s, pl) => s + Object.values(pl.matches).filter((m) => chosenId(m)).length,
          0,
        )}{' '}
        tracks ready to write.
      </span>
    </div>
  );
}
