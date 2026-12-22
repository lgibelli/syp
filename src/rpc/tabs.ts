import { browser, type Browser } from 'wxt/browser';
import { SypError } from '@/core/errors';
import { sleep } from '@/core/util';
import { SERVICE_HOME, SERVICE_ORIGINS, type ServiceId } from '@/services/hosts';

type Tab = Browser.tabs.Tab;

function urlPatterns(service: ServiceId): string[] {
  return SERVICE_ORIGINS[service].map((o) => `${o}/*`);
}

export async function findServiceTabs(service: ServiceId): Promise<Tab[]> {
  try {
    return await browser.tabs.query({ url: urlPatterns(service) });
  } catch {
    return [];
  }
}

export async function findServiceTab(service: ServiceId): Promise<Tab | undefined> {
  const tabs = await findServiceTabs(service);
  // Prefer a tab that finished loading, then the most recently active one.
  return tabs.sort(
    (a, b) =>
      Number(b.status === 'complete') - Number(a.status === 'complete') ||
      Number(b.active) - Number(a.active),
  )[0];
}

/**
 * Waits until the tab has loaded. Reads the status again and again instead of
 * listening for `onUpdated`: a load that ends between reading the status and
 * adding the listener would be missed, and the job would wait for nothing.
 */
export async function waitForTabComplete(tabId: number, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let tab: Tab;
    try {
      tab = await browser.tabs.get(tabId);
    } catch (e) {
      throw new SypError({
        code: 'TabUnavailable',
        message: 'The service tab was closed while loading',
        cause: e,
      });
    }
    if (tab.status === 'complete') return;
    if (Date.now() >= deadline)
      throw new SypError({
        code: 'TabUnavailable',
        message: 'The service tab did not finish loading',
      });
    await sleep(250);
  }
}

export async function openServiceTab(service: ServiceId, active = false): Promise<Tab> {
  const tab = await browser.tabs.create({ url: SERVICE_HOME[service], active });
  if (tab.id === undefined)
    throw new SypError({ code: 'TabUnavailable', message: 'Could not open a tab', service });
  await waitForTabComplete(tab.id);
  // Give the player a moment to bootstrap its own session calls.
  await sleep(1500);
  return browser.tabs.get(tab.id);
}

/** Find an open tab for the service or open one in the background. */
export async function ensureServiceTab(service: ServiceId): Promise<number> {
  const existing = await findServiceTab(service);
  if (existing?.id !== undefined) {
    if (existing.status !== 'complete') await waitForTabComplete(existing.id);
    return existing.id;
  }
  const tab = await openServiceTab(service, false);
  if (tab.id === undefined)
    throw new SypError({ code: 'TabUnavailable', message: 'Could not open a tab', service });
  // Cookie-consent and sign-in pages live on other hosts, where SYP cannot run.
  if (!(await findServiceTabs(service)).some((t) => t.id === tab.id))
    throw new SypError({
      code: 'NotLoggedIn',
      message: 'its tab shows another page, such as a sign-in or cookie prompt',
      service,
    });
  return tab.id;
}

export async function reloadTab(tabId: number): Promise<void> {
  await browser.tabs.reload(tabId);
  // onUpdated fires "loading" first; wait briefly so we do not see the old "complete".
  await sleep(300);
  await waitForTabComplete(tabId);
  await sleep(1500);
}

export async function focusTab(tabId: number): Promise<void> {
  const tab = await browser.tabs.update(tabId, { active: true });
  if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
}

export async function tabExists(tabId: number): Promise<boolean> {
  try {
    await browser.tabs.get(tabId);
    return true;
  } catch {
    return false;
  }
}
