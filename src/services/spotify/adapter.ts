import { SypError } from '@/core/errors';
import type { TrackQuery } from '@/core/matching';
import type { Candidate, PlaylistKind, PlaylistRef, PlaylistSummary, Session } from '@/core/model';
import type { RequestKind } from '@/core/throttle';
import { get, sleep, truncate } from '@/core/util';
import type { AgentResponse } from '@/rpc/agent-protocol';
import { BaseAdapter, PageTransport, type AdapterContext } from '../base';
import type {
  AddResult,
  Capabilities,
  CreatedPlaylist,
  DestinationSnapshot,
  NewPlaylist,
  ReadPage,
  ServiceAdapter,
  ServiceLimits,
} from '../types';
import {
  createPlaylistBody,
  createPlaylistUrl,
  rootlistAddBody,
  rootlistChangesUrl,
  libraryVariables,
  playlistVariables,
  searchVariables,
  SPOTIFY_HOSTS,
  SPOTIFY_OPERATIONS,
  SPOTIFY_PAGES,
  SPOTIFY_URIS,
  type SpotifyOperation,
} from './endpoints';
import type { SpotifySessionInfo } from './page-agent';
import {
  extractChunkNames,
  extractHashes,
  graphqlErrors,
  parseAddToPlaylist,
  parseCreatedPlaylist,
  parseLibrary,
  parseLibraryTracks,
  parsePlaylistPage,
  parseProfile,
  parseSearch,
} from './parse';

const STALE_HASH = 'staleHash';

export class SpotifyAdapter extends BaseAdapter implements ServiceAdapter {
  readonly id = 'spotify' as const;
  readonly name = 'Spotify';
  readonly isrcLookup = false;
  readonly capabilities: Capabilities = {
    readPlaylists: true,
    readLiked: true,
    writePlaylists: true,
    writeLiked: true,
    isrcLookup: false,
    maxAddBatch: SPOTIFY_PAGES.addBatch,
    isrcOnRead: 'no',
  };
  readonly limits: ServiceLimits = {
    readGapMs: 450,
    // Spotify drops rapid writes silently: 4-7s between adds, with jitter.
    writeGapMs: 4500,
    createGapMs: 8000,
    jitterMs: 2500,
  };

  private hashes: Record<SpotifyOperation, string> = Object.fromEntries(
    Object.entries(SPOTIFY_OPERATIONS).map(([k, v]) => [k, v.hash]),
  ) as Record<SpotifyOperation, string>;
  private user?: string;
  private discovered = false;

  constructor(ctx: AdapterContext = {}) {
    super('spotify', ctx);
    this.transport = new PageTransport('spotify', this.tabs);
  }

  /** Let tests and diagnostics see which hashes are in use. */
  currentHashes(): Readonly<Record<SpotifyOperation, string>> {
    return this.hashes;
  }

  async getSession(): Promise<Session> {
    const info = await this.ensureCapture();
    const json = await this.pathfinder('profileAttributes', {});
    const profile = parseProfile(json);
    this.user = profile.username;
    return {
      loggedIn: true,
      user: profile.name ?? profile.username,
      userId: profile.username,
      details: { appVersion: info.appVersion, clientToken: info.hasClientToken },
    };
  }

  async *listPlaylists(): AsyncIterable<PlaylistSummary> {
    if (!this.user) await this.getSession();
    let offset = 0;
    let likedDone = false;
    for (;;) {
      const page = parseLibrary(
        await this.pathfinder('libraryV3', libraryVariables(offset, SPOTIFY_PAGES.library)),
        this.user,
      );
      if (!likedDone) {
        likedDone = true;
        yield {
          service: 'spotify',
          id: 'liked',
          name: 'Liked Songs',
          kind: 'liked',
          owned: true,
          trackCount: page.likedCount,
          url: `${SPOTIFY_HOSTS.web}/collection/tracks`,
        };
      }
      for (const p of page.playlists) yield p;
      offset += SPOTIFY_PAGES.library;
      if (
        offset >= page.totalCount ||
        (page.playlists.length === 0 && page.likedCount === undefined)
      )
        break;
    }
  }

  async readTracks(ref: PlaylistRef, cursor: string | null): Promise<ReadPage> {
    const offset = Number(cursor ?? 0);
    if (ref.kind === 'liked') {
      const page = parseLibraryTracks(
        await this.pathfinder('fetchLibraryTracks', { offset, limit: SPOTIFY_PAGES.likedTracks }),
      );
      const nextOffset = offset + page.rawCount;
      return {
        tracks: page.items.map((i) => i.track),
        next: page.rawCount > 0 && nextOffset < page.totalCount ? String(nextOffset) : null,
        total: page.totalCount,
      };
    }
    const page = parsePlaylistPage(
      await this.pathfinder(
        'fetchPlaylist',
        playlistVariables(SPOTIFY_URIS.playlist(ref.id), offset, SPOTIFY_PAGES.playlist),
      ),
    );
    if (page.episodes > 0)
      this.log(`skipped ${page.episodes} podcast episode(s): only songs are copied`);
    const nextOffset = offset + page.rawCount;
    return {
      tracks: page.items.map((i) => i.track),
      next: page.rawCount > 0 && nextOffset < page.totalCount ? String(nextOffset) : null,
      total: page.totalCount,
    };
  }

  async search(q: TrackQuery): Promise<Candidate[]> {
    return parseSearch(
      await this.pathfinder('searchTracks', searchVariables(q.text, SPOTIFY_PAGES.search)),
    );
  }

  async createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist> {
    const json = await this.request(
      'create',
      {
        url: createPlaylistUrl(p.privacy),
        method: 'POST',
        body: createPlaylistBody(p.name, p.description),
      },
      (resp) => {
        if (!resp.ok) throw this.statusError(resp, 'playlist/v2');
        return this.json(resp, 'playlist/v2');
      },
      { label: 'create playlist' },
    );
    const id = parseCreatedPlaylist(json);
    // File it into the library so it shows up in the sidebar. The playlist
    // exists either way, so a failure here is logged, not fatal.
    try {
      if (!this.user) await this.getSession();
      await this.request(
        'write',
        {
          url: rootlistChangesUrl(this.user!),
          method: 'POST',
          body: rootlistAddBody(SPOTIFY_URIS.playlist(id), Date.now(), p.privacy === 'PUBLIC'),
        },
        (resp) => {
          if (!resp.ok) throw this.statusError(resp, 'rootlist/changes');
        },
        { label: 'add playlist to library' },
      );
    } catch (e) {
      this.log(
        `playlist ${id} was created but not added to your library (${e instanceof Error ? e.message : String(e)}); open it from the link`,
      );
    }
    return { id, name: p.name, url: this.playlistUrl(id) };
  }

  async addTracks(ref: PlaylistRef, ids: string[]): Promise<AddResult> {
    if (ids.length === 0) return { accepted: [], rejected: [] };
    if (ref.kind === 'liked') return this.like(ids);
    const json = await this.pathfinder(
      'addToPlaylist',
      {
        playlistUri: SPOTIFY_URIS.playlist(ref.id),
        playlistItemUris: ids.map(SPOTIFY_URIS.track),
        newPosition: { moveType: 'BOTTOM_OF_PLAYLIST', fromUid: null },
      },
      'write',
    );
    if (!parseAddToPlaylist(json)) {
      throw new SypError({
        code: 'EndpointChanged',
        message: 'addToPlaylist did not report success',
        service: 'spotify',
        details: { body: truncate(JSON.stringify(json), 300) },
      });
    }
    return { accepted: ids, rejected: [] };
  }

  async like(ids: string[]): Promise<AddResult> {
    const json = await this.pathfinder(
      'addToLibrary',
      { libraryItemUris: ids.map(SPOTIFY_URIS.track) },
      'write',
    );
    const typename = get(json, 'data', 'addToLibrary', '__typename');
    if (typeof typename !== 'string' || !/Success/i.test(typename)) {
      throw new SypError({
        code: 'EndpointChanged',
        message: 'addToLibrary did not report success',
        service: 'spotify',
      });
    }
    return { accepted: ids, rejected: [] };
  }

  async snapshot(ref: PlaylistRef): Promise<DestinationSnapshot> {
    const ids: string[] = [];
    let cursor: string | null = null;
    let total: number | undefined;
    do {
      const page: ReadPage = await this.readTracks(ref, cursor);
      for (const t of page.tracks) if (t.ids.spotify) ids.push(t.ids.spotify);
      total ??= page.total;
      cursor = page.next;
    } while (cursor !== null);
    return { ids, total: total ?? ids.length };
  }

  trackUrl(id: string): string {
    return `${SPOTIFY_HOSTS.web}/track/${id}`;
  }

  playlistUrl(id: string, kind: PlaylistKind = 'playlist'): string {
    return kind === 'liked'
      ? `${SPOTIFY_HOSTS.web}/collection/tracks`
      : `${SPOTIFY_HOSTS.web}/playlist/${id}`;
  }

  // ---- internals ---------------------------------------------------------

  private async ensureCapture(): Promise<SpotifySessionInfo> {
    let info = await this.agent<SpotifySessionInfo>('session');
    if (info.hasToken) return info;
    // The sniffer runs at document_start, so a tab that was open before the
    // permission was granted has nothing captured yet. One reload fixes that.
    this.log(
      info.snifferPresent
        ? 'no token captured yet, waiting'
        : 'sniffer not present, reloading the tab',
    );
    if (!info.snifferPresent) await this.tabs.reload();
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      await sleep(1000, this.ctx.signal);
      info = await this.agent<SpotifySessionInfo>('session');
      if (info.hasToken) return info;
    }
    throw new SypError({
      code: 'NotLoggedIn',
      message:
        'Could not capture a Spotify session. Make sure you are logged in at open.spotify.com and the tab is loaded.',
      service: 'spotify',
    });
  }

  /** One Pathfinder operation with hash self-healing. */
  private async pathfinder(
    op: SpotifyOperation,
    variables: Record<string, unknown>,
    kind: RequestKind = 'read',
  ): Promise<unknown> {
    try {
      return await this.pathfinderOnce(op, variables, kind);
    } catch (e) {
      if (e instanceof SypError && e.details?.[STALE_HASH] === true && !this.discovered) {
        this.log(`${op}: persisted query hash is stale, scanning the web-player bundle`);
        // Hashes rotate together with a player release: refresh them all at once.
        await this.discoverHashes(Object.keys(SPOTIFY_OPERATIONS) as SpotifyOperation[]);
        return this.pathfinderOnce(op, variables, kind);
      }
      throw e;
    }
  }

  private pathfinderOnce(
    op: SpotifyOperation,
    variables: Record<string, unknown>,
    kind: RequestKind,
  ): Promise<unknown> {
    const body = JSON.stringify({
      variables,
      operationName: op,
      extensions: { persistedQuery: { version: 1, sha256Hash: this.hashes[op] } },
    });
    return this.request(
      kind,
      { url: SPOTIFY_HOSTS.pathfinder, method: 'POST', body },
      (resp: AgentResponse) => {
        const json = resp.body ? safeJson(resp.body) : undefined;
        const errors = json ? graphqlErrors(json) : { messages: [], persistedQueryNotFound: false };
        if (errors.persistedQueryNotFound || resp.status === 412) {
          throw new SypError({
            code: 'EndpointChanged',
            message: `${op}: persisted query not found`,
            service: 'spotify',
            retryable: false,
            details: { [STALE_HASH]: true },
          });
        }
        if (resp.status === 401) {
          // The player refreshes its token about hourly; the capture follows it.
          throw new SypError({
            code: 'SessionExpired',
            message: `${op}: 401`,
            service: 'spotify',
            retryable: true,
            retryAfterMs: 4000,
          });
        }
        if (!resp.ok) throw this.statusError(resp, op);
        if (json === undefined) throw this.json(resp, op);
        if (get(json, 'data') === undefined || get(json, 'data') === null) {
          throw new SypError({
            code: 'EndpointChanged',
            message: `${op}: ${errors.messages.join(' | ') || 'no data'}`,
            service: 'spotify',
          });
        }
        if (errors.messages.length)
          this.log(`${op}: partial answer: ${truncate(errors.messages.join(' | '), 160)}`);
        return json;
      },
      { label: op },
    );
  }

  /**
   * Re-read operation hashes from the bundles the player loaded. The hash is
   * data read from Spotify's own page, so this does not count as remote code.
   */
  async discoverHashes(
    ops: readonly SpotifyOperation[],
  ): Promise<Partial<Record<SpotifyOperation, string>>> {
    this.discovered = true;
    const urls = await this.agent<string[]>('scriptUrls');
    const found: Partial<Record<SpotifyOperation, string>> = {};
    const missing = new Set<SpotifyOperation>(ops);
    const seen = new Set<string>();
    const queue = [...urls];
    let fetched = 0;
    while (queue.length > 0 && missing.size > 0 && fetched < 40) {
      const url = queue.shift()!;
      if (seen.has(url)) continue;
      seen.add(url);
      let text: string;
      try {
        const resp = await fetch(url, { credentials: 'omit' });
        if (!resp.ok) continue;
        text = await resp.text();
        fetched++;
      } catch {
        continue;
      }
      for (const [op, hash] of Object.entries(extractHashes(text, [...missing]))) {
        found[op as SpotifyOperation] = hash!;
        this.hashes[op as SpotifyOperation] = hash!;
        missing.delete(op as SpotifyOperation);
      }
      // Lazily loaded chunks live next to the main bundle.
      const base = url.slice(0, url.lastIndexOf('/') + 1);
      for (const name of extractChunkNames(text)) {
        const u = base + name;
        if (!seen.has(u)) queue.push(u);
      }
    }
    this.log(
      `hash discovery: found ${Object.keys(found).join(', ') || 'nothing'}; missing ${[...missing].join(', ') || 'none'}`,
    );
    return found;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
