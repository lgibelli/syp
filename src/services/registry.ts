import type { ServiceId } from '@/core/model';
import { SERVICE_IDS, SERVICE_NAMES } from '@/core/model';
import type { Settings } from '@/core/settings';
import { AmazonAdapter } from './amazon/adapter';
import { AppleAdapter } from './apple/adapter';
import type { AdapterContext } from './base';
import { SpotifyAdapter } from './spotify/adapter';
import type { Capabilities, ServiceAdapter } from './types';
import { YtmusicAdapter } from './ytmusic/adapter';

export interface ServiceInfo {
  id: ServiceId;
  name: string;
  capabilities: Capabilities;
  /** Short note shown in the UI next to the service. */
  note?: string;
}

/** Static facts about each service, available without a tab. */
export function serviceInfo(id: ServiceId): ServiceInfo {
  const a = createAdapter(id);
  return { id, name: a.name, capabilities: a.capabilities, note: NOTES[id] };
}

export function allServices(): ServiceInfo[] {
  return SERVICE_IDS.map(serviceInfo);
}

const NOTES: Partial<Record<ServiceId, string>> = {
  spotify: 'Writes are paced slowly because Spotify silently drops rapid adds.',
  ytmusic:
    'Playlists are capped at 5,000 items. Creating many playlists quickly can be gated by YouTube.',
  apple:
    'Experimental, not yet tested with a real account. About 250 requests per hour; "Library Songs" stands in for favourites.',
  amazon: 'Experimental, not yet tested with a real account.',
};

export function createAdapter(
  id: ServiceId,
  ctx: AdapterContext = {},
  settings?: Settings,
): ServiceAdapter {
  switch (id) {
    case 'spotify':
      return new SpotifyAdapter(ctx);
    case 'ytmusic':
      return new YtmusicAdapter(ctx, settings?.ytmusic.createCapPerSession ?? 20);
    case 'apple':
      return new AppleAdapter(ctx);
    case 'amazon':
      return new AmazonAdapter(ctx, settings?.amazon.transport ?? 'page');
  }
}

export { SERVICE_NAMES };
