import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { waitForTabComplete } from '@/rpc/tabs';

/** Answers each `tabs.get` with the next status, repeating the last one. */
function tabStatuses(...statuses: string[]) {
  let i = 0;
  return vi.spyOn(browser.tabs, 'get').mockImplementation((async () => ({
    id: 7,
    status: statuses[Math.min(i++, statuses.length - 1)],
  })) as unknown as typeof browser.tabs.get);
}

describe('waitForTabComplete', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns at once when the tab has loaded', async () => {
    const get = tabStatuses('complete');
    await waitForTabComplete(7);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('notices a load that ends without any event reaching SYP', async () => {
    tabStatuses('loading', 'complete');
    const waiting = waitForTabComplete(7);
    await vi.advanceTimersByTimeAsync(250);
    await expect(waiting).resolves.toBeUndefined();
  });

  it('gives up on a tab that never finishes loading', async () => {
    tabStatuses('loading');
    const waiting = expect(waitForTabComplete(7, 1000)).rejects.toMatchObject({
      code: 'TabUnavailable',
      message: expect.stringContaining('did not finish loading'),
    });
    await vi.advanceTimersByTimeAsync(1250);
    await waiting;
  });

  it('stops waiting when the tab is closed', async () => {
    vi.spyOn(browser.tabs, 'get').mockRejectedValue(new Error('No tab with id: 7.'));
    await expect(waitForTabComplete(7)).rejects.toMatchObject({ code: 'TabUnavailable' });
  });
});
