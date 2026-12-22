import { browser } from 'wxt/browser';
import { hostPatternsFor, SERVICE_IDS, SERVICE_ORIGINS, type ServiceId } from '@/services/hosts';

/**
 * Content scripts that must run at document_start in the page's MAIN world.
 * They are registered only after the user granted that service's hosts.
 */
const RUNTIME_SCRIPTS: Partial<Record<ServiceId, { id: string; js: string }>> = {
  spotify: { id: 'syp-spotify-sniffer', js: 'content-scripts/spotify-sniffer.js' },
};

export async function hasServicePermission(service: ServiceId): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: hostPatternsFor(service) });
  } catch {
    return false;
  }
}

export async function grantedServices(): Promise<ServiceId[]> {
  const out: ServiceId[] = [];
  for (const s of SERVICE_IDS) if (await hasServicePermission(s)) out.push(s);
  return out;
}

/** Must be called from a user gesture (a click in the app page). */
export async function requestServicePermission(service: ServiceId): Promise<boolean> {
  const granted = await browser.permissions.request({ origins: hostPatternsFor(service) });
  if (granted) await registerRuntimeScripts(service);
  return granted;
}

export async function removeServicePermission(service: ServiceId): Promise<void> {
  await unregisterRuntimeScripts(service);
  try {
    await browser.permissions.remove({ origins: hostPatternsFor(service) });
  } catch {
    // Some browsers refuse to remove; nothing to do.
  }
}

export async function registerRuntimeScripts(service: ServiceId): Promise<void> {
  const spec = RUNTIME_SCRIPTS[service];
  if (!spec) return;
  const matches = SERVICE_ORIGINS[service].map((o) => `${o}/*`);
  const existing = await browser.scripting.getRegisteredContentScripts({ ids: [spec.id] });
  const script = {
    id: spec.id,
    js: [spec.js],
    matches,
    runAt: 'document_start' as const,
    world: 'MAIN' as const,
    persistAcrossSessions: true,
    allFrames: false,
  };
  if (existing.length > 0) await browser.scripting.updateContentScripts([script]);
  else await browser.scripting.registerContentScripts([script]);
}

export async function unregisterRuntimeScripts(service: ServiceId): Promise<void> {
  const spec = RUNTIME_SCRIPTS[service];
  if (!spec) return;
  try {
    await browser.scripting.unregisterContentScripts({ ids: [spec.id] });
  } catch {
    // not registered
  }
}

/** Make the registered scripts match the granted permissions (install, update, startup). */
export async function syncRuntimeScripts(): Promise<void> {
  for (const service of SERVICE_IDS) {
    if (!RUNTIME_SCRIPTS[service]) continue;
    if (await hasServicePermission(service)) await registerRuntimeScripts(service);
    else await unregisterRuntimeScripts(service);
  }
}

export function runtimeScriptFor(service: ServiceId): boolean {
  return Boolean(RUNTIME_SCRIPTS[service]);
}
