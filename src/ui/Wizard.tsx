import { useEffect, useMemo, useState } from 'preact/hooks';
import { describeError, toSypError } from '@/core/errors';
import type { ExportFormat, JobDestination, JobSource } from '@/core/job';
import { jobManager, type NewJobPlaylist } from '@/core/job-manager';
import { SERVICE_NAMES, type Playlist, type PlaylistSummary, type ServiceId } from '@/core/model';
import { importText, type ImportResult } from '@/io/detect';
import { openServiceTab } from '@/rpc/tabs';
import { createAdapter, serviceInfo } from '@/services/registry';
import { navigate, useGrantedServices, useSettings } from './hooks';
import { ISSUES_URL } from './links';
import { ServicePicker } from './ServicePicker';

type SourceChoice = { kind: 'service'; service: ServiceId } | { kind: 'file' };
type DestChoice = { kind: 'service'; service: ServiceId } | { kind: 'file'; format: ExportFormat };

interface Row {
  id: string;
  summary?: PlaylistSummary;
  playlist?: Playlist;
  name: string;
  count?: number;
  kind: 'playlist' | 'liked';
}

const STEPS = ['Source', 'Destination', 'Options', 'Start'];

export function Wizard() {
  const [settings, updateSettings] = useSettings();
  const [granted, refreshGranted] = useGrantedServices();
  const [step, setStep] = useState(0);
  const [source, setSource] = useState<SourceChoice>();
  const [dest, setDest] = useState<DestChoice>();
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [fileInfo, setFileInfo] = useState<{ name: string; result: ImportResult }>();
  const [mode, setMode] = useState<'create' | 'append'>('create');
  const [nameTemplate, setNameTemplate] = useState('{name}');
  const [privacy, setPrivacy] = useState<'PRIVATE' | 'PUBLIC' | 'UNLISTED'>('PRIVATE');
  const [likedMode, setLikedMode] = useState<'playlist' | 'like'>('playlist');
  const [autoAccept, setAutoAccept] = useState(false);
  const [destPlaylists, setDestPlaylists] = useState<PlaylistSummary[]>([]);
  const [appendTargets, setAppendTargets] = useState<Record<string, string>>({});
  const [ack, setAck] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string>();

  useEffect(() => {
    if (!settings) return;
    setNameTemplate(settings.nameTemplate);
    setPrivacy(settings.createPrivate ? 'PRIVATE' : 'PUBLIC');
    setLikedMode(settings.ytmusic.likedMode);
  }, [settings]);

  const loadServicePlaylists = async (service: ServiceId) => {
    setLoading(true);
    setLoadError(undefined);
    setRows([]);
    setSelected(new Set());
    try {
      const adapter = createAdapter(service, {}, settings);
      await adapter.getSession();
      const out: Row[] = [];
      for await (const p of adapter.listPlaylists()) {
        out.push({ id: p.id, summary: p, name: p.name, count: p.trackCount, kind: p.kind });
        setRows([...out]);
      }
    } catch (e) {
      setLoadError(describeError(e) + (toSypError(e).message ? ` (${toSypError(e).message})` : ''));
    } finally {
      setLoading(false);
    }
  };

  const pickSourceService = (service: ServiceId) => {
    setSource({ kind: 'service', service });
    void loadServicePlaylists(service);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setLoadError(undefined);
    try {
      const text = await file.text();
      const result = importText(text, file.name);
      setFileInfo({ name: file.name, result });
      const out: Row[] = result.playlists.map((p, i) => ({
        id: `file-${i}`,
        playlist: p,
        name: p.name,
        count: p.tracks.length,
        kind: p.kind,
      }));
      setRows(out);
      setSelected(new Set(out.map((r) => r.id)));
      setSource({ kind: 'file' });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  };

  const pickDestService = async (service: ServiceId) => {
    setDest({ kind: 'service', service });
    setDestPlaylists([]);
    try {
      const adapter = createAdapter(service, {}, settings);
      const out: PlaylistSummary[] = [];
      for await (const p of adapter.listPlaylists())
        if (p.owned && p.kind === 'playlist') out.push(p);
      setDestPlaylists(out);
    } catch {
      // Append mode will simply have nothing to pick from.
    }
  };

  const visibleRows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? rows.filter((r) => r.name.toLowerCase().includes(f)) : rows;
  }, [rows, filter]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const hasLiked = selectedRows.some((r) => r.kind === 'liked');
  const destInfo = dest?.kind === 'service' ? serviceInfo(dest.service) : undefined;
  const needsAck =
    dest?.kind === 'service' && settings && !settings.accountNoticeAcked[dest.service];
  const totalTracks = selectedRows.reduce((s, r) => s + (r.count ?? 0), 0);
  const slowDestination = dest?.kind === 'service' && dest.service === 'apple' && totalTracks > 200;

  const start = async () => {
    if (!source || !dest || !settings) return;
    setStarting(true);
    setStartError(undefined);
    try {
      if (needsAck && dest.kind === 'service')
        await updateSettings({
          accountNoticeAcked: { ...settings.accountNoticeAcked, [dest.service]: true },
        });
      const playlists: NewJobPlaylist[] = selectedRows.map((r) => ({
        sourceId: r.summary?.id ?? r.id,
        name: r.name,
        description: r.summary?.description ?? r.playlist?.description,
        kind: r.kind,
        expectedCount: r.count,
        sourceUrl: r.summary?.url,
        tracks: r.playlist?.tracks,
      }));
      const jobSource: JobSource =
        source.kind === 'service'
          ? {
              kind: 'service',
              service: source.service,
              playlists: selectedRows.map((r) => r.summary!).filter(Boolean),
            }
          : {
              kind: 'file',
              fileName: fileInfo?.name ?? 'file',
              format: fileInfo?.result.format ?? 'syp',
              playlists: [],
            };
      const jobDest: JobDestination =
        dest.kind === 'service'
          ? {
              kind: 'service',
              service: dest.service,
              mode,
              nameTemplate,
              privacy,
              likedMode,
              appendTargets:
                mode === 'append'
                  ? Object.fromEntries(
                      Object.entries(appendTargets)
                        .filter(([, id]) => id)
                        .map(([src, id]) => [
                          src,
                          { id, name: destPlaylists.find((p) => p.id === id)?.name ?? id },
                        ]),
                    )
                  : undefined,
            }
          : { kind: 'file', format: dest.format };
      const sourceLabel =
        source.kind === 'service' ? SERVICE_NAMES[source.service] : (fileInfo?.name ?? 'file');
      const destLabel =
        dest.kind === 'service' ? SERVICE_NAMES[dest.service] : `${dest.format.toUpperCase()} file`;
      const job = await jobManager.create({
        name: `${sourceLabel} → ${destLabel} (${selectedRows.length} playlist${selectedRows.length === 1 ? '' : 's'})`,
        source: jobSource,
        destination: jobDest,
        options: {
          autoAcceptReview: autoAccept,
          allowUploads: settings.ytmusic.allowUploads,
          allowVideos: settings.ytmusic.allowVideos,
          verifyWrites: settings.verifyWrites,
          thresholds: settings.thresholds,
        },
        playlists,
      });
      void jobManager.start(job.id);
      navigate(`/jobs/${job.id}`);
    } catch (e) {
      setStartError(describeError(e));
    } finally {
      setStarting(false);
    }
  };

  const canNext = [source !== undefined && selected.size > 0, dest !== undefined, true, false][
    step
  ];

  return (
    <div>
      <h1>New transfer</h1>
      <div class="steps">
        {STEPS.map((s, i) => (
          <span key={s} class={`step${i === step ? ' active' : i < step ? ' done' : ''}`}>
            {i + 1}. {s}
          </span>
        ))}
      </div>

      {step === 0 ? (
        <div class="stack">
          <div class="card">
            <h2>Copy from a service</h2>
            <ServicePicker
              granted={granted}
              onGranted={refreshGranted}
              selected={source?.kind === 'service' ? source.service : undefined}
              onSelect={pickSourceService}
              need="read"
            />
            {source?.kind === 'service' ? <ExperimentalBanner service={source.service} /> : null}
          </div>
          <div class="card">
            <h2>…or import a file</h2>
            <p class="muted small">
              SYP JSON, CSV (SYP, Exportify or TuneMyMusic columns), spotify-backup playlists.json,
              or a plain "Artist - Title" list.
            </p>
            <label class="btn file-button">
              Choose a file…
              <input
                type="file"
                accept=".json,.csv,.txt,application/json,text/csv,text/plain"
                onChange={(e) => void onFile(e.currentTarget.files?.[0])}
              />
            </label>
            {fileInfo ? (
              <p class="small">
                Read <strong>{fileInfo.name}</strong> as {fileInfo.result.format}.{' '}
                {fileInfo.result.warnings.map((w) => (
                  <span class="muted">{w} </span>
                ))}
              </p>
            ) : null}
          </div>
          {loadError ? (
            <div class="banner bad row between">
              <span>{loadError}</span>
              {source?.kind === 'service' ? (
                <span class="row">
                  <button onClick={() => void openServiceTab(source.service, true)}>
                    Open {SERVICE_NAMES[source.service]}
                  </button>
                  <button onClick={() => void loadServicePlaylists(source.service)}>Retry</button>
                </span>
              ) : null}
            </div>
          ) : null}
          {rows.length > 0 || loading ? (
            <div class="card">
              <div class="row between">
                <h2>
                  Playlists{' '}
                  {loading ? (
                    <span class="badge">loading…</span>
                  ) : (
                    <span class="badge muted">{rows.length}</span>
                  )}
                </h2>
                <span class="row">
                  <input
                    type="search"
                    placeholder="Filter"
                    value={filter}
                    onInput={(e) => setFilter(e.currentTarget.value)}
                  />
                  <button
                    class="small"
                    onClick={() => setSelected(new Set(visibleRows.map((r) => r.id)))}
                  >
                    Select all
                  </button>
                  <button class="small" onClick={() => setSelected(new Set())}>
                    None
                  </button>
                </span>
              </div>
              <div class="scroll">
                <table>
                  <thead>
                    <tr>
                      <th></th>
                      <th>Name</th>
                      <th>Tracks</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((r) => (
                      <tr key={r.id} class="selectable" onClick={() => toggle(r.id)}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selected.has(r.id)}
                            onChange={() => toggle(r.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </td>
                        <td>{r.name}</td>
                        <td>{r.count ?? '–'}</td>
                        <td>
                          {r.kind === 'liked' ? (
                            <span class="badge">liked</span>
                          ) : r.summary && !r.summary.owned ? (
                            <span class="badge muted">not yours</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div class="stack">
          <div class="card">
            <h2>Copy to a service</h2>
            <ServicePicker
              granted={granted}
              onGranted={refreshGranted}
              selected={dest?.kind === 'service' ? dest.service : undefined}
              onSelect={(s) => void pickDestService(s)}
              need="write"
            />
          </div>
          <div class="card">
            <h2>…or export to a file</h2>
            <div class="row">
              <button
                class={dest?.kind === 'file' && dest.format === 'syp' ? 'primary' : ''}
                onClick={() => setDest({ kind: 'file', format: 'syp' })}
              >
                SYP JSON (full data, re-importable)
              </button>
              <button
                class={dest?.kind === 'file' && dest.format === 'csv' ? 'primary' : ''}
                onClick={() => setDest({ kind: 'file', format: 'csv' })}
              >
                CSV
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div class="stack">
          {dest?.kind === 'service' ? (
            <div class="card stack">
              <h2>Destination playlists on {destInfo?.name}</h2>
              <div class="row">
                <label class="check">
                  <input
                    type="radio"
                    checked={mode === 'create'}
                    onChange={() => setMode('create')}
                  />{' '}
                  Create new playlists
                </label>
                <label class="check">
                  <input
                    type="radio"
                    checked={mode === 'append'}
                    onChange={() => setMode('append')}
                    disabled={destPlaylists.length === 0}
                  />{' '}
                  Append to existing playlists
                </label>
              </div>
              {mode === 'create' ? (
                <div class="row">
                  <label class="field">
                    Name template{' '}
                    <span class="muted small">
                      {'{name} = source name, {service} = source service'}
                    </span>
                    <input
                      type="text"
                      value={nameTemplate}
                      onInput={(e) => setNameTemplate(e.currentTarget.value)}
                    />
                  </label>
                  <label class="field">
                    Visibility
                    <select
                      value={privacy}
                      onChange={(e) => setPrivacy(e.currentTarget.value as typeof privacy)}
                    >
                      <option value="PRIVATE">Private</option>
                      <option value="UNLISTED">Unlisted (where supported)</option>
                      <option value="PUBLIC">Public</option>
                    </select>
                  </label>
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Append to</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedRows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td>
                          <select
                            value={appendTargets[r.summary?.id ?? r.id] ?? ''}
                            onChange={(e) =>
                              setAppendTargets({
                                ...appendTargets,
                                [r.summary?.id ?? r.id]: e.currentTarget.value,
                              })
                            }
                          >
                            <option value="">Create new</option>
                            {destPlaylists.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {hasLiked && dest.service === 'ytmusic' ? (
                <label class="field">
                  Liked Songs on YouTube Music
                  <select
                    value={likedMode}
                    onChange={(e) => setLikedMode(e.currentTarget.value as typeof likedMode)}
                  >
                    <option value="playlist">Copy into a playlist (recommended)</option>
                    <option value="like">Like each song (affects recommendations)</option>
                  </select>
                </label>
              ) : null}
              <label class="check">
                <input
                  type="checkbox"
                  checked={autoAccept}
                  onChange={(e) => setAutoAccept(e.currentTarget.checked)}
                />
                Accept uncertain matches automatically (skip the review step; not recommended)
              </label>
            </div>
          ) : (
            <div class="card">
              <p>
                The selected playlists will be read and saved as a{' '}
                {dest?.kind === 'file' ? dest.format.toUpperCase() : ''} file.
              </p>
            </div>
          )}
        </div>
      ) : null}

      {step === 3 ? (
        <div class="stack">
          <div class="card">
            <h2>Summary</h2>
            <p>
              <strong>{selectedRows.length}</strong> playlist{selectedRows.length === 1 ? '' : 's'}{' '}
              ({totalTracks || '?'} tracks) from{' '}
              <strong>
                {source?.kind === 'service' ? SERVICE_NAMES[source.service] : fileInfo?.name}
              </strong>{' '}
              to{' '}
              <strong>
                {dest?.kind === 'service'
                  ? SERVICE_NAMES[dest.service]
                  : `${dest?.format.toUpperCase()} file`}
              </strong>
              .
            </p>
            {slowDestination ? (
              <div class="banner warn">
                Apple Music limits requests to about 250 per hour. Tracks with an ISRC are looked up
                25 at a time, the rest one search each, so this may take a while. You can leave this
                tab open in the background; the job is saved and can be resumed.
              </div>
            ) : null}
            {source?.kind === 'service' &&
            !(dest?.kind === 'service' && dest.service === source.service) ? (
              <ExperimentalBanner service={source.service} />
            ) : null}
            {dest?.kind === 'service' ? <ExperimentalBanner service={dest.service} /> : null}
          </div>
          {needsAck && dest?.kind === 'service' ? (
            <div class="card">
              <h2>Before the first write to {SERVICE_NAMES[dest.service]}</h2>
              <p>
                SYP acts like a fast user on your own account, using the web player you are logged
                into. The services' terms discourage automation, so SYP paces its requests gently to
                stay well within normal use and only touches your own playlists. Your data goes only
                to the services you choose, never to us.
              </p>
              <label class="check">
                <input
                  type="checkbox"
                  checked={ack}
                  onChange={(e) => setAck(e.currentTarget.checked)}
                />{' '}
                I understand
              </label>
            </div>
          ) : null}
          {startError ? <div class="banner bad">{startError}</div> : null}
        </div>
      ) : null}

      <div class="row between" style="margin-top:1rem">
        <button disabled={step === 0} onClick={() => setStep(step - 1)}>
          Back
        </button>
        {step < 3 ? (
          <button class="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
            Next
          </button>
        ) : (
          <button
            class="primary"
            disabled={starting || (Boolean(needsAck) && !ack)}
            onClick={() => void start()}
          >
            {starting ? 'Starting…' : 'Start'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Warns that a service has not been tested with a real account yet. */
function ExperimentalBanner({ service }: { service: ServiceId }) {
  const info = serviceInfo(service);
  if (!info.capabilities.experimental) return null;
  return (
    <div class="banner warn">
      {info.name} support is experimental: it has not been tested with a real account yet and may
      not work. If something fails, run "Check services" and{' '}
      <a href={ISSUES_URL} target="_blank" rel="noreferrer">
        report it on GitHub
      </a>
      .
    </div>
  );
}
