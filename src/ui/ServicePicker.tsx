import { useState } from 'preact/hooks';
import { SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/core/model';
import { requestServicePermission } from '@/rpc/permissions';
import { serviceInfo } from '@/services/registry';

interface Props {
  granted: ServiceId[];
  onGranted: () => void;
  selected?: ServiceId;
  onSelect: (s: ServiceId) => void;
  /** Filter to services that can do this. */
  need: 'read' | 'write';
}

export function ServicePicker({ granted, onGranted, selected, onSelect, need }: Props) {
  const [busy, setBusy] = useState<ServiceId>();
  const [error, setError] = useState<string>();

  const grant = async (s: ServiceId) => {
    setBusy(s);
    setError(undefined);
    try {
      const ok = await requestServicePermission(s);
      if (!ok) setError(`Access to ${SERVICE_NAMES[s]} was not granted.`);
      onGranted();
      if (ok) onSelect(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div class="stack">
      <div class="grid">
        {SERVICE_IDS.map((s) => {
          const info = serviceInfo(s);
          const can =
            need === 'read' ? info.capabilities.readPlaylists : info.capabilities.writePlaylists;
          const has = granted.includes(s);
          return (
            <div
              key={s}
              class={`service-card${selected === s ? ' selected' : ''}`}
              onClick={() => (has && can ? onSelect(s) : undefined)}
              role="button"
              tabIndex={0}
            >
              <div class="row between">
                <span class="name">{info.name}</span>
                {info.capabilities.experimental ? (
                  <span class="badge warn">experimental</span>
                ) : null}
              </div>
              <div class="small muted">{info.note}</div>
              <div class="row">
                {!can ? (
                  <span class="badge muted">cannot {need}</span>
                ) : has ? (
                  <span class="badge ok">access granted</span>
                ) : (
                  <button
                    class="small"
                    disabled={busy === s}
                    onClick={(e) => {
                      e.stopPropagation();
                      void grant(s);
                    }}
                  >
                    {busy === s ? 'Asking…' : `Allow access to ${info.name}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {error ? <div class="banner bad">{error}</div> : null}
    </div>
  );
}
