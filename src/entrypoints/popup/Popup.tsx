import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/core/model';
import { grantedServices } from '@/rpc/permissions';
import { findServiceTab } from '@/rpc/tabs';

interface Row {
  id: ServiceId;
  granted: boolean;
  tabOpen: boolean;
}

export function Popup() {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    void (async () => {
      const granted = await grantedServices();
      const out: Row[] = [];
      for (const id of SERVICE_IDS) {
        const has = granted.includes(id);
        out.push({
          id,
          granted: has,
          tabOpen: has ? (await findServiceTab(id)) !== undefined : false,
        });
      }
      setRows(out);
    })();
  }, []);

  const openApp = async (hash = '') => {
    const url = browser.runtime.getURL('/app.html') + hash;
    const existing = (
      await browser.tabs.query({ url: browser.runtime.getURL('/app.html') + '*' })
    )[0];
    if (existing?.id !== undefined) {
      await browser.tabs.update(existing.id, { active: true, url });
      if (existing.windowId !== undefined)
        await browser.windows.update(existing.windowId, { focused: true });
    } else await browser.tabs.create({ url });
    window.close();
  };

  return (
    <div class="popup">
      <div class="row between" style="margin-bottom:.5rem">
        <strong>SYP</strong>
        <span class="small muted">Sync Your Playlists</span>
      </div>
      {rows.map((r) => (
        <div class="service" key={r.id}>
          <span>{SERVICE_NAMES[r.id]}</span>
          {!r.granted ? (
            <span class="badge muted">not enabled</span>
          ) : r.tabOpen ? (
            <span class="badge ok">tab open</span>
          ) : (
            <span class="badge">no tab</span>
          )}
        </div>
      ))}
      <div class="stack" style="margin-top:.8rem">
        <button class="primary" onClick={() => void openApp('#/')}>
          Open SYP
        </button>
        <button onClick={() => void openApp('#/jobs')}>Jobs</button>
      </div>
    </div>
  );
}
