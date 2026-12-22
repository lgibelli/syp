import type { BrowserContext, Route } from '@playwright/test';

export interface MockTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** "m:ss" */
  length: string;
}

export interface MockPlaylist {
  id: string;
  name: string;
  tracks: MockTrack[];
  privacy: string;
}

const browseRun = (text: string, browseId: string) => ({
  text,
  navigationEndpoint: { browseEndpoint: { browseId } },
});
const column = (runs: unknown[]) => ({
  musicResponsiveListItemFlexColumnRenderer: { text: { runs } },
});
const dot = { text: ' • ' };

function listItem(t: MockTrack, columns: unknown[]) {
  return {
    musicResponsiveListItemRenderer: {
      flexColumns: columns,
      overlay: {
        musicItemThumbnailOverlayRenderer: {
          content: {
            musicPlayButtonRenderer: {
              playNavigationEndpoint: {
                watchEndpoint: {
                  videoId: t.id,
                  watchEndpointMusicSupportedConfigs: {
                    watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

/**
 * A stand-in for music.youtube.com, served through Playwright routing: the real
 * extension talks to it from a real tab, no account and no network involved.
 * Response shapes follow `src/services/ytmusic/fixtures`.
 */
export class MockYtmusic {
  playlists: MockPlaylist[] = [];
  /** What search can find. */
  catalog: MockTrack[] = [];
  /** The next N browse calls are answered as if signed out (200, no contents). */
  signedOutReads = 0;
  /** Playlists the account can list but no longer open. */
  readonly hidden = new Set<string>();
  /** Every accepted `edit_playlist` call, as lists of video IDs. */
  readonly adds: string[][] = [];
  pageLoads = 0;
  /** Runs after tracks were stored and before the answer goes out. */
  onAdded?: () => Promise<void>;

  async attach(context: BrowserContext): Promise<void> {
    await context.addCookies([
      { name: 'SAPISID', value: 'mock', url: 'https://music.youtube.com', secure: true },
    ]);
    await context.route('https://music.youtube.com/**', (route) => this.handle(route));
    // Routing misses the first load of tabs opened by the extension, so have one ready to reuse.
    const tab = await context.newPage();
    await tab.goto('https://music.youtube.com/');
  }

  private async handle(route: Route): Promise<void> {
    const { pathname } = new URL(route.request().url());
    const api = '/youtubei/v1/';
    if (!pathname.startsWith(api)) {
      if (route.request().resourceType() === 'document') this.pageLoads++;
      await route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>Mock YouTube Music</title><script>
          const cfg = { LOGGED_IN: true, INNERTUBE_CLIENT_VERSION: '1.0', SESSION_INDEX: '0',
            VISITOR_DATA: 'mock', USER_SESSION_ID: 'mock',
            INNERTUBE_CONTEXT: { client: { clientName: 'WEB_REMIX', clientVersion: '1.0' } } };
          window.ytcfg = { get: (k) => cfg[k] };
        </script>`,
      });
      return;
    }
    const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    const json = await this.answer(pathname.slice(api.length), body);
    // The tab may be gone by now: some tests close it mid-request.
    await route.fulfill({ json }).catch(() => {});
  }

  private async answer(endpoint: string, body: Record<string, unknown>): Promise<unknown> {
    switch (endpoint) {
      case 'browse':
        return this.browse(String(body.browseId));
      case 'search':
        return this.search(String(body.query));
      case 'playlist/create': {
        const id = `PLmock${this.playlists.length + 1}`;
        this.playlists.push({
          id,
          name: String(body.title),
          tracks: [],
          privacy: String(body.privacyStatus),
        });
        return { playlistId: id };
      }
      case 'browse/edit_playlist': {
        const ids = (body.actions as { addedVideoId: string }[]).map((a) => a.addedVideoId);
        const target = this.playlists.find((p) => p.id === body.playlistId)!;
        this.adds.push(ids);
        target.tracks.push(...ids.map((id) => this.catalog.find((t) => t.id === id)!));
        await this.onAdded?.();
        return { status: 'STATUS_SUCCEEDED' };
      }
      default:
        return {};
    }
  }

  private browse(browseId: string): unknown {
    const signedIn = this.signedOutReads <= 0;
    if (!signedIn) this.signedOutReads--;
    const responseContext = {
      serviceTrackingParams: [
        { service: 'GFEEDBACK', params: [{ key: 'logged_in', value: signedIn ? '1' : '0' }] },
      ],
    };
    if (!signedIn) return { responseContext, microformat: {} };
    if (browseId === 'FEmusic_liked_playlists')
      return { responseContext, contents: this.libraryGrid() };
    const playlist = this.playlists.find((p) => `VL${p.id}` === browseId);
    if (!playlist || this.hidden.has(playlist.id)) return { responseContext, microformat: {} };
    return {
      responseContext,
      contents: {
        musicEditablePlaylistDetailHeaderRenderer: {
          header: {
            musicResponsiveHeaderRenderer: {
              title: { runs: [{ text: playlist.name }] },
              secondSubtitle: { runs: [{ text: `${playlist.tracks.length} songs` }] },
            },
          },
        },
        musicPlaylistShelfRenderer: {
          contents: playlist.tracks.map((t) => ({
            musicResponsiveListItemRenderer: {
              ...listItem(t, [
                column([{ text: t.title }]),
                column([browseRun(t.artist, 'UCmock')]),
                column([browseRun(t.album, 'MPREmock')]),
              ]).musicResponsiveListItemRenderer,
              fixedColumns: [
                {
                  musicResponsiveListItemFixedColumnRenderer: { text: { simpleText: t.length } },
                },
              ],
            },
          })),
        },
      },
    };
  }

  private libraryGrid(): unknown {
    return {
      gridRenderer: {
        items: this.playlists.map((p) => ({
          musicTwoRowItemRenderer: {
            title: { runs: [browseRun(p.name, `VL${p.id}`)] },
            subtitle: { runs: [{ text: 'Me' }, dot, { text: `${p.tracks.length} songs` }] },
            menu: {
              menuRenderer: {
                items: [
                  {
                    menuNavigationItemRenderer: {
                      navigationEndpoint: { playlistEditorEndpoint: { playlistId: p.id } },
                    },
                  },
                ],
              },
            },
          },
        })),
      },
    };
  }

  private search(query: string): unknown {
    const q = query.toLowerCase();
    const hits = this.catalog.filter((t) => q.includes(t.title.toLowerCase().split(' (')[0]!));
    return {
      contents: {
        musicShelfRenderer: {
          contents: hits.map((t) =>
            listItem(t, [
              column([{ text: t.title }]),
              column([
                browseRun(t.artist, 'UCmock'),
                dot,
                browseRun(t.album, 'MPREmock'),
                dot,
                { text: t.length },
              ]),
            ]),
          ),
        },
      },
    };
  }
}
