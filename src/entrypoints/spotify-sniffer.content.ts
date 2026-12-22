import { defineContentScript } from 'wxt/utils/define-content-script';

/**
 * Passive token capture for Spotify. Runs in the page's MAIN world at
 * document_start and records the headers the web player itself sends
 * (authorization, client-token, spotify-app-version). SYP never mints tokens.
 *
 * Registered at runtime, only after the user granted access to open.spotify.com.
 */
export interface SpotifyCapture {
  authorization?: string;
  clientToken?: string;
  appVersion?: string;
  capturedAt?: number;
}

export const SPOTIFY_CAPTURE_KEY = '__sypSpotifyCapture';

export default defineContentScript({
  matches: ['https://open.spotify.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  registration: 'runtime',
  main() {
    const w = window as unknown as Record<string, unknown>;
    if (w[SPOTIFY_CAPTURE_KEY]) return;
    const store: SpotifyCapture = {};
    Object.defineProperty(window, SPOTIFY_CAPTURE_KEY, {
      value: store,
      enumerable: false,
      configurable: true,
      writable: false,
    });

    const isSpotify = (url: string) => {
      try {
        return new URL(url, location.href).hostname.endsWith('spotify.com');
      } catch {
        return false;
      }
    };

    const capture = (name: string, value: string) => {
      const n = name.toLowerCase();
      if (n === 'authorization' && /^Bearer\s+\S+/i.test(value)) {
        store.authorization = value;
        store.capturedAt = Date.now();
      } else if (n === 'client-token' && value) {
        store.clientToken = value;
      } else if (n === 'spotify-app-version' && value) {
        store.appVersion = value;
      }
    };

    const scanHeaders = (headers: HeadersInit | undefined) => {
      if (!headers) return;
      if (headers instanceof Headers) headers.forEach((v, k) => capture(k, v));
      else if (Array.isArray(headers)) for (const [k, v] of headers) capture(k, v);
      else for (const [k, v] of Object.entries(headers)) capture(k, String(v));
    };

    const origFetch = window.fetch;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      try {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (isSpotify(url)) {
          scanHeaders(init?.headers);
          if (input instanceof Request) input.headers.forEach((v, k) => capture(k, v));
        }
      } catch {
        // never interfere with the page
      }
      return origFetch.call(this, input, init);
    };

    const origOpen = XMLHttpRequest.prototype.open;
    const origSet = XMLHttpRequest.prototype.setRequestHeader;
    const urls = new WeakMap<XMLHttpRequest, string>();
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
      try {
        urls.set(this, String(args[1] ?? ''));
      } catch {
        // ignore
      }
      return (origOpen as (...a: unknown[]) => void).apply(this, args);
    } as typeof XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.setRequestHeader = function (
      this: XMLHttpRequest,
      name: string,
      value: string,
    ) {
      try {
        const url = urls.get(this) ?? '';
        if (!url || isSpotify(url)) capture(name, value);
      } catch {
        // ignore
      }
      return origSet.call(this, name, value);
    };
  },
});
