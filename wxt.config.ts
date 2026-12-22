import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';
import { allHostPatterns } from './src/services/hosts';

const SERVICE_PATTERNS = allHostPatterns();

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  srcDir: 'src',
  manifestVersion: 3,
  imports: false,
  outDir: 'dist',
  vite: () => ({
    plugins: [preact()],
    build: { sourcemap: false },
  }),
  manifest: ({ browser }) => ({
    name: 'SYP - Sync Your Playlists',
    short_name: 'SYP',
    description:
      'Export, import and copy playlists between Spotify, YouTube Music, Apple Music and Amazon Music, inside your own browser.',
    permissions: ['storage', 'scripting', 'unlimitedStorage'],
    // Chrome: every service host is optional and requested at runtime.
    // Firefox MV3 treats host_permissions as optional by default.
    ...(browser === 'firefox'
      ? { host_permissions: SERVICE_PATTERNS }
      : { optional_host_permissions: SERVICE_PATTERNS }),
    minimum_chrome_version: '116',
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: { id: 'syp@lgibelli.github.io', strict_min_version: '128.0' },
          },
        }
      : {}),
  }),
  hooks: {
    // Content scripts registered at runtime add their `matches` to
    // host_permissions. SYP requests host access per service instead, so move
    // those hosts back to optional_host_permissions on Chromium builds.
    'build:manifestGenerated': (wxt, manifest) => {
      if (wxt.config.browser === 'firefox') return;
      const hosts: string[] = manifest.host_permissions ?? [];
      const kept = hosts.filter((h) => !SERVICE_PATTERNS.includes(h));
      if (kept.length > 0) manifest.host_permissions = kept;
      else delete manifest.host_permissions;
      manifest.optional_host_permissions = Array.from(
        new Set([...(manifest.optional_host_permissions ?? []), ...SERVICE_PATTERNS]),
      );
    },
  },
});
