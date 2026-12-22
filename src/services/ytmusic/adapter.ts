import { SypError, toSypError } from '@/core/errors';
import type { AlbumCandidate, TrackQuery } from '@/core/matching';
import type { Candidate, PlaylistKind, PlaylistRef, PlaylistSummary, Session } from '@/core/model';
import type { RequestKind } from '@/core/throttle';
import { asString, get, sleep, truncate } from '@/core/util';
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
  sanitizeTitle,
  stripHtml,
  YTM_BROWSE,
  YTM_ENDPOINTS,
  YTM_HOSTS,
  YTM_LIMITS,
  YTM_SEARCH_PARAMS,
} from './endpoints';
import type { YtmSessionInfo } from './page-agent';
import {
  itemToCandidate,
  itemToTrack,
  parseAlbumBrowse,
  parseAlbumSearch,
  parseContinuation,
  parseCreateResponse,
  parseEditResponse,
  parseLibraryPlaylists,
  parsePlaylistBrowse,
  parseSearchItems,
  signedIn,
} from './parse';

export class YtmusicAdapter extends BaseAdapter implements ServiceAdapter {
  readonly id = 'ytmusic' as const;
  readonly name = 'YouTube Music';
  readonly isrcLookup = false;
  readonly capabilities: Capabilities = {
    readPlaylists: true,
    readLiked: true,
    writePlaylists: true,
    writeLiked: true,
    isrcLookup: false,
    maxAddBatch: YTM_LIMITS.addBatch,
    maxPlaylistSize: YTM_LIMITS.maxPlaylistSize,
    isrcOnRead: 'no',
  };
  readonly limits: ServiceLimits = {
    readGapMs: 700,
    writeGapMs: 2000,
    createGapMs: 45_000,
    jitterMs: 1500,
    createCapPerSession: 20,
  };

  private authMode: 'full' | 'legacy' = 'full';
  private readonly recentCreates = new Map<string, number>();
  private createsThisSession = 0;

  constructor(
    ctx: AdapterContext = {},
    private readonly createCap = 20,
  ) {
    super('ytmusic', ctx);
    this.transport = new PageTransport('ytmusic', this.tabs);
  }

  async getSession(): Promise<Session> {
    const info = await this.agent<YtmSessionInfo>('session');
    if (!info.loggedIn || !info.hasSapisid) {
      throw new SypError({
        code: 'NotLoggedIn',
        message: 'Not logged in to YouTube Music',
        service: 'ytmusic',
      });
    }
    if (!info.hasContext)
      throw new SypError({
        code: 'EndpointChanged',
        message: 'ytcfg has no INnerTube context',
        service: 'ytmusic',
      });
    return {
      loggedIn: true,
      details: {
        clientVersion: info.clientVersion,
        brandAccount: info.delegated,
        sessionIndex: info.sessionIndex,
        authMode: this.authMode,
      },
    };
  }

  async *listPlaylists(): AsyncIterable<PlaylistSummary> {
    yield {
      service: 'ytmusic',
      id: YTM_BROWSE.likedMusic,
      name: 'Liked Music',
      kind: 'liked',
      owned: true,
      url: this.playlistUrl(YTM_BROWSE.likedMusic, 'liked'),
    };
    let json = await this.browseSignedIn({ browseId: YTM_BROWSE.libraryPlaylists });
    for (;;) {
      const page = parseLibraryPlaylists(json);
      for (const p of page.playlists) yield p;
      if (!page.continuation) break;
      json = await this.browseSignedIn(
        { browseId: YTM_BROWSE.libraryPlaylists },
        `&ctoken=${page.continuation}&continuation=${page.continuation}`,
      );
    }
  }

  async readTracks(ref: PlaylistRef, cursor: string | null): Promise<ReadPage> {
    if (cursor) {
      const page = parseContinuation(await this.browseSignedIn({ continuation: cursor }));
      return { tracks: page.items.map(itemToTrack), next: page.continuation ?? null };
    }
    const browseId =
      ref.kind === 'liked'
        ? YTM_BROWSE.playlistPrefix + YTM_BROWSE.likedMusic
        : YTM_BROWSE.playlistPrefix + ref.id;
    const page = parsePlaylistBrowse(await this.browseSignedIn({ browseId }));
    return {
      tracks: page.items.map(itemToTrack),
      next: page.continuation ?? null,
      total: page.trackCount,
    };
  }

  async search(q: TrackQuery): Promise<Candidate[]> {
    const songs = parseSearchItems(
      await this.innertube(
        YTM_ENDPOINTS.search,
        { query: q.text, params: YTM_SEARCH_PARAMS.songs },
        'read',
      ),
    );
    let items = songs.map((i) => ({ ...i, kind: i.kind ?? ('song' as const) }));
    if (items.length === 0) {
      const videos = parseSearchItems(
        await this.innertube(
          YTM_ENDPOINTS.search,
          { query: q.text, params: YTM_SEARCH_PARAMS.videos },
          'read',
        ),
      );
      items = videos.map((i) => ({ ...i, kind: i.kind ?? ('video' as const) }));
    }
    return items.map(itemToCandidate).filter((c): c is Candidate => c !== undefined);
  }

  async findAlbum(artist: string, album: string): Promise<AlbumCandidate[]> {
    return parseAlbumSearch(
      await this.innertube(
        YTM_ENDPOINTS.search,
        { query: `${artist} ${album}`.trim(), params: YTM_SEARCH_PARAMS.albums },
        'read',
      ),
    );
  }

  async getAlbumTracks(albumId: string): Promise<Candidate[]> {
    const page = parseAlbumBrowse(
      await this.innertube(YTM_ENDPOINTS.browse, { browseId: albumId }, 'read'),
    );
    return page.tracks.map(itemToCandidate).filter((c): c is Candidate => c !== undefined);
  }

  async createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist> {
    if (this.createsThisSession >= this.createCap) {
      throw new SypError({
        code: 'HardStop',
        message: `Reached the per-session cap of ${this.createCap} playlist creations on YouTube Music. Resume later or raise the cap in Settings.`,
        service: 'ytmusic',
        retryable: false,
      });
    }
    const payload: Record<string, unknown> = {
      title: sanitizeTitle(p.name),
      description: stripHtml(p.description) ?? '',
      privacyStatus: p.privacy,
    };
    if (p.trackIds?.length) payload.videoIds = p.trackIds;
    const outcome = parseCreateResponse(
      await this.innertube(YTM_ENDPOINTS.playlistCreate, payload, 'create'),
    );
    if (!outcome.ok) {
      throw new SypError({
        code: outcome.gated ? 'HardStop' : 'EndpointChanged',
        message: outcome.gated
          ? 'YouTube Music is not accepting new playlists from this account right now (creation gate). SYP will pause and try again later.'
          : `playlist/create: ${outcome.message}`,
        service: 'ytmusic',
        retryable: false,
        retryAfterMs: outcome.gated ? 2 * 3600_000 : undefined,
      });
    }
    this.createsThisSession++;
    this.recentCreates.set(outcome.playlistId, Date.now());
    return {
      id: outcome.playlistId,
      name: payload.title as string,
      url: this.playlistUrl(outcome.playlistId),
    };
  }

  async addTracks(ref: PlaylistRef, ids: string[]): Promise<AddResult> {
    if (ids.length === 0) return { accepted: [], rejected: [] };
    if (ref.kind === 'liked') return this.like(ids);
    const result: AddResult = { accepted: [], rejected: [] };
    await this.addBatch(ref.id, ids, result);
    return result;
  }

  async like(ids: string[]): Promise<AddResult> {
    const result: AddResult = { accepted: [], rejected: [] };
    for (const videoId of ids) {
      try {
        await this.innertube(YTM_ENDPOINTS.like, { target: { videoId } }, 'write');
        result.accepted.push(videoId);
      } catch (e) {
        const err = toSypError(e);
        if (err.code === 'InvalidInput') {
          this.log(`like ${videoId} rejected: ${err.message}`);
          result.rejected.push(videoId);
        } else throw err;
      }
    }
    return result;
  }

  async snapshot(ref: PlaylistRef): Promise<DestinationSnapshot> {
    const ids: string[] = [];
    let cursor: string | null = null;
    let total: number | undefined;
    do {
      const page: ReadPage = await this.readTracks(ref, cursor);
      total ??= page.total;
      for (const t of page.tracks) if (t.ids.ytmusic) ids.push(t.ids.ytmusic);
      cursor = page.next;
    } while (cursor !== null);
    // The header count lags right after writes (live: "7 tracks" with 15 listed)
    // and also counts hidden items: never report fewer than were listed.
    return { ids, total: Math.max(total ?? 0, ids.length) };
  }

  trackUrl(id: string): string {
    return `${YTM_HOSTS.origin}/watch?v=${id}`;
  }

  playlistUrl(id: string, kind: PlaylistKind = 'playlist'): string {
    return `${YTM_HOSTS.origin}/playlist?list=${kind === 'liked' ? YTM_BROWSE.likedMusic : id}`;
  }

  // ---- internals ---------------------------------------------------------

  /** One batch with bisecting on failure: a single bad videoId fails a whole batch. */
  private async addBatch(playlistId: string, ids: string[], result: AddResult): Promise<void> {
    try {
      const outcome = parseEditResponse(await this.editPlaylist(playlistId, ids));
      if (!outcome.succeeded) {
        throw new SypError({
          code: 'InvalidInput',
          message: outcome.message ?? outcome.status ?? 'edit_playlist did not succeed',
          service: 'ytmusic',
          retryable: false,
        });
      }
      result.accepted.push(...ids);
    } catch (e) {
      const err = toSypError(e);
      const splittable = err.code === 'InvalidInput' || err.code === 'EndpointChanged';
      if (!splittable) throw err;
      if (ids.length === 1) {
        this.log(`videoId ${ids[0]} rejected: ${truncate(err.message, 120)}`);
        result.rejected.push(ids[0]!);
        return;
      }
      const mid = Math.ceil(ids.length / 2);
      this.log(`batch of ${ids.length} failed (${truncate(err.message, 80)}), splitting`);
      await this.addBatch(playlistId, ids.slice(0, mid), result);
      await this.addBatch(playlistId, ids.slice(mid), result);
    }
  }

  private async editPlaylist(playlistId: string, ids: string[]): Promise<unknown> {
    const payload = {
      playlistId,
      actions: ids.map((v) => ({
        action: 'ACTION_ADD_VIDEO',
        addedVideoId: v,
        dedupeOption: 'DEDUPE_OPTION_SKIP',
      })),
    };
    const createdAt = this.recentCreates.get(playlistId);
    const maxSettle =
      createdAt !== undefined && Date.now() - createdAt < 180_000 ? YTM_LIMITS.settleRetries : 2;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.innertube(YTM_ENDPOINTS.editPlaylist, payload, 'write');
      } catch (e) {
        const err = toSypError(e);
        const status = err.details?.status;
        if (status === 400 && /maximum playlist size/i.test(err.message)) {
          throw new SypError({
            code: 'PlaylistFull',
            message: 'This YouTube Music playlist is full (5,000 items)',
            service: 'ytmusic',
            retryable: false,
          });
        }
        const settling =
          (status === 409 || (status === 400 && /precondition/i.test(err.message))) &&
          attempt < maxSettle;
        if (!settling) throw err;
        this.log(
          `edit_playlist ${status} on a fresh playlist, waiting ${YTM_LIMITS.settleGapMs / 1000}s (${attempt + 1}/${maxSettle})`,
        );
        await sleep(YTM_LIMITS.settleGapMs, this.ctx.signal);
      }
    }
  }

  /**
   * Browse the user's own content. When YouTube Music silently treats the
   * request as signed out, reload its tab to refresh the session and retry once.
   */
  private async browseSignedIn(
    payload: Record<string, unknown>,
    extraQuery = '',
  ): Promise<unknown> {
    const read = () => this.innertube(YTM_ENDPOINTS.browse, payload, 'read', extraQuery);
    const first = await read();
    if (signedIn(first) !== false) return first;
    this.log('YouTube Music answered as signed out; reloading its tab and retrying once');
    await this.tabs.reload();
    const second = await read();
    if (signedIn(second) !== false) return second;
    throw new SypError({
      code: 'SessionExpired',
      message: 'YouTube Music treats this session as signed out',
      service: 'ytmusic',
      retryable: false,
    });
  }

  private innertube(
    endpoint: string,
    payload: Record<string, unknown>,
    kind: RequestKind,
    extraQuery = '',
  ): Promise<unknown> {
    return this.request(
      kind,
      {
        url: `${YTM_HOSTS.api}${endpoint}${YTM_HOSTS.params}${extraQuery}`,
        method: 'POST',
        body: JSON.stringify(payload),
        authMode: this.authMode,
      },
      (resp: AgentResponse) => this.classify(resp, endpoint),
      { label: endpoint },
    );
  }

  private classify(resp: AgentResponse, endpoint: string): unknown {
    const json = resp.body ? safeJson(resp.body) : undefined;
    const message = asString(get(json, 'error', 'message')) ?? truncate(resp.body, 160);
    if (resp.status === 401 && this.authMode === 'full') {
      // Try the legacy single-hash Authorization once before giving up.
      this.authMode = 'legacy';
      this.log('401 with the 3-hash authorization, falling back to the legacy SAPISIDHASH');
      throw new SypError({
        code: 'SessionExpired',
        message: `${endpoint}: 401`,
        service: 'ytmusic',
        retryable: true,
        retryAfterMs: 500,
      });
    }
    if (resp.status === 401)
      throw new SypError({
        code: 'SessionExpired',
        message: `${endpoint}: 401 ${message}`,
        service: 'ytmusic',
        retryable: false,
      });
    if (resp.status === 403)
      throw new SypError({
        code: 'NotLoggedIn',
        message: `${endpoint}: 403 ${message}`,
        service: 'ytmusic',
        retryable: false,
      });
    if (resp.status === 429) {
      if (/automated queries|unusual traffic/i.test(resp.body)) {
        throw new SypError({
          code: 'HardStop',
          message:
            'YouTube flagged automated traffic. SYP paused this job; resume in an hour or so.',
          service: 'ytmusic',
          retryable: false,
          retryAfterMs: 3600_000,
        });
      }
      if (/too many playlists|creating too many/i.test(resp.body)) {
        throw new SypError({
          code: 'HardStop',
          message:
            'YouTube Music says this account created too many playlists. Pausing for a few hours.',
          service: 'ytmusic',
          retryable: false,
          retryAfterMs: 3 * 3600_000,
        });
      }
      throw new SypError({
        code: 'RateLimited',
        message: `${endpoint}: 429`,
        service: 'ytmusic',
        retryAfterMs: 30_000,
      });
    }
    if (resp.status === 400 || resp.status === 409 || resp.status === 404) {
      throw new SypError({
        code: 'InvalidInput',
        message: `${endpoint}: ${resp.status} ${message}`,
        service: 'ytmusic',
        retryable: false,
      });
    }
    if (!resp.ok) throw this.statusError(resp, endpoint);
    if (json === undefined) return this.json(resp, endpoint);
    return json;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
