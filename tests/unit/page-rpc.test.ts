import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { AGENT_GLOBAL } from '@/rpc/agent-protocol';
import { callAgent } from '@/rpc/page-rpc';

interface Injection {
  target: { tabId: number };
  world?: string;
  func?: (...args: unknown[]) => unknown;
  args?: unknown[];
  files?: string[];
}

/** Simulate Chrome: run `func` in a fake page global, or "inject" an agent file. */
function fakeScripting(page: Record<string, unknown>, calls: string[]) {
  return vi.fn(async (injection: Injection) => {
    if (injection.files) {
      calls.push(`inject:${injection.files.join(',')}`);
      page[AGENT_GLOBAL] = {
        spotify: {
          version: () => 1,
          echo: (x: unknown) => Promise.resolve({ got: x }),
          boom: () => Promise.reject(Object.assign(new Error('nope'), { code: 'NotLoggedIn' })),
        },
      };
      return [{ result: undefined }];
    }
    calls.push(`call:${String(injection.args?.[2])}`);
    const original = globalThis as unknown as Record<string, unknown>;
    const saved = original[AGENT_GLOBAL];
    original[AGENT_GLOBAL] = page[AGENT_GLOBAL];
    try {
      const result = await injection.func!(...(injection.args ?? []));
      return [{ result }];
    } finally {
      original[AGENT_GLOBAL] = saved;
    }
  });
}

describe('callAgent', () => {
  let page: Record<string, unknown>;
  let calls: string[];
  beforeEach(() => {
    page = {};
    calls = [];
    (browser.scripting as unknown as { executeScript: unknown }).executeScript = fakeScripting(
      page,
      calls,
    );
  });

  it('installs the agent on demand and returns the value', async () => {
    const r = await callAgent<{ got: number }>(7, 'spotify', 'echo', [42]);
    expect(r).toEqual({ got: 42 });
    expect(calls).toEqual(['call:echo', 'inject:/spotify-agent.js', 'call:echo']);
  });

  it('maps agent errors to SypErrors with the agent code', async () => {
    await expect(callAgent(7, 'spotify', 'boom')).rejects.toMatchObject({
      name: 'SypError',
      code: 'NotLoggedIn',
      message: 'nope',
    });
  });

  it('maps injection failures to TabUnavailable', async () => {
    (browser.scripting as unknown as { executeScript: unknown }).executeScript = vi.fn(async () => {
      throw new Error('No tab with id: 7.');
    });
    await expect(callAgent(7, 'spotify', 'echo')).rejects.toMatchObject({ code: 'TabUnavailable' });
  });
});
