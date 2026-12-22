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
  spotify: 'Songs are added slowly, because Spotify can lose some when they arrive too fast.',
  ytmusic:
    'Up to 5,000 songs per playlist. YouTube may pause you if you create many playlists in a short time.',
  apple:
    'Experimental, not yet tested with a real account. Large playlists take a while, because Apple limits requests per hour.',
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
