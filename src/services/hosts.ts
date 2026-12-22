/**
 * Host match patterns per service. These are the only hosts SYP ever asks
 * permission for, and they are requested at runtime, one service at a time.
 *
 * Keep this file free of imports: it is read by wxt.config.ts at build time.
 */
export const SERVICE_IDS = ['spotify', 'ytmusic', 'apple', 'amazon'] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

/** The web-player origins a service tab can live on. */
export const SERVICE_ORIGINS: Record<ServiceId, readonly string[]> = {
  spotify: ['https://open.spotify.com'],
  ytmusic: ['https://music.youtube.com'],
  apple: ['https://music.apple.com'],
  amazon: [
    'https://music.amazon.com',
    'https://music.amazon.co.uk',
    'https://music.amazon.de',
    'https://music.amazon.fr',
    'https://music.amazon.it',
    'https://music.amazon.es',
    'https://music.amazon.ca',
    'https://music.amazon.com.au',
    'https://music.amazon.co.jp',
    'https://music.amazon.in',
    'https://music.amazon.com.br',
    'https://music.amazon.com.mx',
  ],
};

/**
 * Extra origins a service adapter may call from the extension origin as a
 * fallback (never the primary path). Amazon's GraphQL host authenticates with
 * a header token rather than cookies, so it can be reached from the extension
 * if the page's CORS policy refuses it.
 */
export const SERVICE_EXTRA_ORIGINS: Record<ServiceId, readonly string[]> = {
  // The web-player bundles, scanned for rotated GraphQL hashes (data, not code).
  spotify: ['https://open.spotifycdn.com'],
  ytmusic: [],
  apple: [],
  amazon: ['https://gql.music.amazon.dev'],
};

export function hostPatternsFor(service: ServiceId): string[] {
  return [...SERVICE_ORIGINS[service], ...SERVICE_EXTRA_ORIGINS[service]].map((o) => `${o}/*`);
}

export function allHostPatterns(): string[] {
  return SERVICE_IDS.flatMap((s) => hostPatternsFor(s));
}

/** The default web-player URL to open for a service. */
export const SERVICE_HOME: Record<ServiceId, string> = {
  spotify: 'https://open.spotify.com/',
  ytmusic: 'https://music.youtube.com/',
  apple: 'https://music.apple.com/',
  amazon: 'https://music.amazon.com/',
};
