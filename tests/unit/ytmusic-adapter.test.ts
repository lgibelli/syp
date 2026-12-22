import { describe, expect, it, vi } from 'vitest';
import type { AgentResponse } from '@/rpc/agent-protocol';
import { YtmusicAdapter } from '@/services/ytmusic/adapter';
import playlistBrowse from '@/services/ytmusic/fixtures/playlistBrowse.json';

const tracking = (value: '0' | '1') => ({
  responseContext: {
    serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value }] }],
  },
});
const signedOut = { ...tracking('0'), microformat: {} };
const visible = { ...playlistBrowse, ...tracking('1') };

/** Adapter whose transport replays `bodies` in order (the last one repeats). */
function adapterReplaying(...bodies: unknown[]) {
  const log: string[] = [];
  const adapter = new YtmusicAdapter({ log: (l) => log.push(l), paceFactor: 0 });
  const request = vi.fn(async (): Promise<AgentResponse> => {
    const body = bodies.length > 1 ? bodies.shift() : bodies[0];
    return { status: 200, ok: true, url: '', headers: {}, body: JSON.stringify(body) };
  });
  Object.assign(adapter, { transport: { request } });
  const reload = vi.spyOn(adapter.tabs, 'reload').mockResolvedValue(1);
  return { adapter, request, reload, log };
}

const ref = { service: 'ytmusic', id: 'PL1', kind: 'playlist' } as const;

describe('ytmusic adapter session recovery', () => {
  it('reloads the tab once when a read comes back signed out', async () => {
    const { adapter, request, reload, log } = adapterReplaying(signedOut, visible);
    const page = await adapter.readTracks(ref, null);
    expect(page.tracks.length).toBe(2);
    expect(request).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(log.join('\n')).toMatch(/signed out/);
  });

  it('reports an expired session when reloading does not help', async () => {
    const { adapter, request, reload } = adapterReplaying(signedOut);
    await expect(adapter.readTracks(ref, null)).rejects.toMatchObject({ code: 'SessionExpired' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when signed in but the playlist is not available', async () => {
    const { adapter, reload } = adapterReplaying(tracking('1'));
    await expect(adapter.readTracks(ref, null)).rejects.toMatchObject({ code: 'NotFound' });
    expect(reload).not.toHaveBeenCalled();
  });
});
