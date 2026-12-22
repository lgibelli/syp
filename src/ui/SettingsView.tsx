import { useEffect, useState } from 'preact/hooks';
import { matchCacheStore } from '@/core/job-store';
import { SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/core/model';
import { removeServicePermission, requestServicePermission } from '@/rpc/permissions';
import { useGrantedServices, useSettings } from './hooks';

export function SettingsView() {
  const [settings, update] = useSettings();
  const [granted, refreshGranted] = useGrantedServices();
  const [cacheCount, setCacheCount] = useState<number>();
  useEffect(() => {
    void matchCacheStore.count().then(setCacheCount);
  }, []);
  if (!settings) return <p class="muted">Loading…</p>;

  const togglePermission = async (s: ServiceId) => {
    if (granted.includes(s)) await removeServicePermission(s);
    else await requestServicePermission(s);
    refreshGranted();
  };

  return (
    <div>
      <h1>Settings</h1>
      <div class="card stack">
        <h2>Services</h2>
        <p class="muted small">
          SYP only asks for access to the web players you enable. Access can be removed at any time.
        </p>
        {SERVICE_IDS.map((s) => (
          <div class="row between" key={s}>
            <span>
              {SERVICE_NAMES[s]}{' '}
              {granted.includes(s) ? (
                <span class="badge ok">enabled</span>
              ) : (
                <span class="badge muted">not enabled</span>
              )}
            </span>
            <button class="small" onClick={() => void togglePermission(s)}>
              {granted.includes(s) ? 'Remove access' : 'Allow access'}
            </button>
          </div>
        ))}
      </div>

      <div class="card stack">
        <h2>Pacing</h2>
        <label class="field">
          Rate preset
          <select
            value={settings.ratePreset}
            onChange={(e) =>
              void update({ ratePreset: e.currentTarget.value as typeof settings.ratePreset })
            }
          >
            <option value="gentle">
              Gentle (recommended): twice the normal spacing between requests
            </option>
            <option value="normal">Normal: the adapter defaults</option>
          </select>
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.verifyWrites}
            onChange={(e) => void update({ verifyWrites: e.currentTarget.checked })}
          />
          Verify after every write batch and re-queue anything the service silently dropped
          (recommended)
        </label>
        <label class="field">
          Apple Music requests per rolling hour
          <input
            type="number"
            min={20}
            max={1000}
            value={settings.apple.hourlyBudget}
            onChange={(e) =>
              void update({
                apple: { ...settings.apple, hourlyBudget: Number(e.currentTarget.value) },
              })
            }
          />
        </label>
      </div>

      <div class="card stack">
        <h2>Matching</h2>
        <div class="row">
          <label class="field">
            Auto-accept at or above
            <input
              type="number"
              min={0.5}
              max={1}
              step={0.01}
              value={settings.thresholds.auto}
              onChange={(e) =>
                void update({
                  thresholds: { ...settings.thresholds, auto: Number(e.currentTarget.value) },
                })
              }
            />
          </label>
          <label class="field">
            Review at or above
            <input
              type="number"
              min={0.3}
              max={1}
              step={0.01}
              value={settings.thresholds.review}
              onChange={(e) =>
                void update({
                  thresholds: { ...settings.thresholds, review: Number(e.currentTarget.value) },
                })
              }
            />
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.ytmusic.allowVideos}
            onChange={(e) =>
              void update({
                ytmusic: { ...settings.ytmusic, allowVideos: e.currentTarget.checked },
              })
            }
          />
          YouTube Music: allow official music videos when no song version exists
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.ytmusic.allowUploads}
            onChange={(e) =>
              void update({
                ytmusic: { ...settings.ytmusic, allowUploads: e.currentTarget.checked },
              })
            }
          />
          YouTube Music: allow user uploads as a last resort
        </label>
        <div class="row between">
          <span>
            Match cache: {cacheCount ?? '…'} entries{' '}
            <span class="muted small">(re-syncs reuse earlier matches)</span>
          </span>
          <button
            class="small"
            onClick={() => {
              void matchCacheStore.clear().then(() => setCacheCount(0));
            }}
          >
            Clear cache
          </button>
        </div>
      </div>

      <div class="card stack">
        <h2>Writing</h2>
        <label class="field">
          Default name template for created playlists
          <input
            type="text"
            value={settings.nameTemplate}
            onChange={(e) => void update({ nameTemplate: e.currentTarget.value || '{name}' })}
          />
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.createPrivate}
            onChange={(e) => void update({ createPrivate: e.currentTarget.checked })}
          />
          Create playlists as private
        </label>
        <label class="field">
          YouTube Music: Liked Songs default
          <select
            value={settings.ytmusic.likedMode}
            onChange={(e) =>
              void update({
                ytmusic: {
                  ...settings.ytmusic,
                  likedMode: e.currentTarget.value as 'playlist' | 'like',
                },
              })
            }
          >
            <option value="playlist">Copy into a playlist</option>
            <option value="like">Like each song</option>
          </select>
        </label>
        <label class="field">
          YouTube Music: playlist creations per session
          <input
            type="number"
            min={1}
            max={500}
            value={settings.ytmusic.createCapPerSession}
            onChange={(e) =>
              void update({
                ytmusic: {
                  ...settings.ytmusic,
                  createCapPerSession: Number(e.currentTarget.value),
                },
              })
            }
          />
        </label>
        <label class="field">
          Amazon Music transport (experimental)
          <select
            value={settings.amazon.transport}
            onChange={(e) =>
              void update({
                amazon: {
                  ...settings.amazon,
                  transport: e.currentTarget.value as 'page' | 'extension',
                },
              })
            }
          >
            <option value="page">From the page (default)</option>
            <option value="extension">From the extension origin</option>
          </select>
        </label>
      </div>
    </div>
  );
}
