import { SypError, toSypError } from '@/core/errors';
import type { TrackQuery } from '@/core/matching';
import type { Candidate, PlaylistKind, PlaylistRef, PlaylistSummary, Session } from '@/core/model';
import type { RequestKind } from '@/core/throttle';
import { truncate } from '@/core/util';
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';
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
  addTracksBody,
  ampEdgeUrl,
  ampUrl,
  APPLE_HOSTS,
  APPLE_LIMITS,
  APPLE_PATHS,
  createPlaylistBody,
  resolveNext,
} from './endpoints';
import type { AppleSessionInfo } from './page-agent';
import {
  groupByIsrc,
  parseCatalogSongs,
  parseCreatedPlaylist,
  parseErrorMessage,
  parseLibraryPlaylists,
  parseLibrarySongs,
  parseSearch,
  parseStorefront,
  parseSubscription,
} from './parse';

export class AppleAdapter extends BaseAdapter implements ServiceAdapter {
  readonly id = 'apple' as const;
  readonly name = 'Apple Music';
  readonly isrcLookup = true;
  readonly capabilities: Capabilities = {
    readPlaylists: true,
    // "Favorite Songs" has no confirmed endpoint yet (Phase 0). Library songs are exposed instead.
    readLiked: true,
    writePlaylists: true,
    // "Like" on Apple Music means adding to the library.
    writeLiked: true,
    isrcLookup: true,
    isrcBatch: APPLE_LIMITS.isrcBatch,
    maxAddBatch: APPLE_LIMITS.addBatch,
    isrcOnRead: 'yes',
    // No Apple Music account was available for live verification before v1.
    experimental: true,
  };
  readonly limits: ServiceLimits = {
    readGapMs: 700,
    writeGapMs: 2500,
    createGapMs: 5000,
    jitterMs: 1200,
    hourlyBudget: APPLE_LIMITS.hourlyBudgetDefault,
  };

  private storefront?: string;

  constructor(ctx: AdapterContext = {}) {
    super('apple', ctx);
    this.transport = new PageTransport('apple', this.tabs);
  }

  async getSession(): Promise<Session> {
    const info = await this.agent<AppleSessionInfo>('session');
    if (!info.hasUserToken)
      throw new SypError({
        code: 'NotLoggedIn',
        message: 'Not logged in to Apple Music',
        service: 'apple',
      });
    if (!info.hasDeveloperToken)
      throw new SypError({
        code: 'EndpointChanged',
        message: 'Could not read the Apple Music developer token',
        service: 'apple',
      });
    this.storefront = info.storefront ?? (await this.fetchStorefront());
    let subscribed: boolean | undefined;
    try {
      subscribed = parseSubscription(await this.get(APPLE_PATHS.account, 'account'));
    } catch (e) {
      const err = toSypError(e);
      if (err.code === 'SubscriptionRequired') subscribed = false;
      else this.log(`subscription check failed: ${err.message}`);
    }
    if (subscribed === false) {
      throw new SypError({
        code: 'SubscriptionRequired',
        message: 'Apple Music needs an active subscription for library access',
        service: 'apple',
      });
    }
    return {
      loggedIn: true,
      region: this.storefront,
      subscribed,
      details: { tokenSource: info.source, authorized: info.isAuthorized },
    };
  }

  async *listPlaylists(): AsyncIterable<PlaylistSummary> {
    yield {
      service: 'apple',
      id: 'library-songs',
      name: 'Library Songs',
      kind: 'liked',
      owned: true,
      url: `${APPLE_HOSTS.origin}/library/songs`,
    };
    let url: string | undefined = ampUrl(APPLE_PATHS.libraryPlaylists(APPLE_LIMITS.pageSize));
    while (url) {
      const page = parseLibraryPlaylists(await this.getUrl(url, 'library playlists'));
      for (const p of page.items) yield p;
      url = resolveNext(page.next, APPLE_HOSTS.amp);
    }
  }

  async readTracks(ref: PlaylistRef, cursor: string | null): Promise<ReadPage> {
    const url =
      cursor ??
      ampUrl(
        ref.kind === 'liked'
          ? APPLE_PATHS.librarySongs(APPLE_LIMITS.pageSize)
          : APPLE_PATHS.libraryPlaylistTracks(ref.id, APPLE_LIMITS.pageSize),
      );
    const page = parseLibrarySongs(await this.getUrl(url, 'tracks', { emptyOn404: true }));
    return {
      tracks: page.items.map((i) => i.track),
      next: resolveNext(page.next, APPLE_HOSTS.amp) ?? null,
      total: page.total,
    };
  }

  async search(q: TrackQuery): Promise<Candidate[]> {
    const sf = await this.ensureStorefront();
    return parseSearch(
      await this.getUrl(
        ampEdgeUrl(APPLE_PATHS.search(sf, q.text, APPLE_LIMITS.searchLimit)),
        'search',
      ),
    );
  }

  async findByIsrc(isrcs: string[]): Promise<Map<string, Candidate[]>> {
    const sf = await this.ensureStorefront();
    const out = new Map<string, Candidate[]>();
    for (let i = 0; i < isrcs.length; i += APPLE_LIMITS.isrcBatch) {
      const batch = isrcs.slice(i, i + APPLE_LIMITS.isrcBatch);
      const found = groupByIsrc(
        parseCatalogSongs(
          await this.getUrl(ampUrl(APPLE_PATHS.songsByIsrc(sf, batch)), 'songs by isrc'),
        ),
      );
      for (const isrc of batch) out.set(isrc, found.get(isrc.toUpperCase()) ?? []);
    }
    return out;
  }

  async createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist> {
    const json = await this.request(
      'create',
      {
        url: ampUrl(APPLE_PATHS.createPlaylist),
        method: 'POST',
        body: createPlaylistBody(p.name, p.description, p.privacy === 'PUBLIC', p.trackIds ?? []),
      },
      (resp) => this.classify(resp, 'create playlist', 'write'),
      { label: 'create playlist' },
    );
    const created = parseCreatedPlaylist(json);
    return { id: created.id, name: created.name ?? p.name, url: this.playlistUrl(created.id) };
  }

  async addTracks(ref: PlaylistRef, ids: string[]): Promise<AddResult> {
    if (ids.length === 0) return { accepted: [], rejected: [] };
    if (ref.kind === 'liked') return this.like(ids);
    const result: AddResult = { accepted: [], rejected: [] };
    await this.addBatch(ref.id, ids, result);
    return result;
  }

  async like(ids: string[]): Promise<AddResult> {
    await this.request(
      'write',
      { url: ampUrl(APPLE_PATHS.addToLibrary(ids)), method: 'POST' },
      (resp) => this.classify(resp, 'add to library', 'write'),
      { label: 'add to library' },
    );
    return { accepted: ids, rejected: [] };
  }

  async snapshot(ref: PlaylistRef): Promise<DestinationSnapshot> {
    const ids: string[] = [];
    let cursor: string | null = null;
    let total: number | undefined;
    do {
      const page: ReadPage = await this.readTracks(ref, cursor);
      total ??= page.total;
      for (const t of page.tracks) if (t.ids.apple) ids.push(t.ids.apple);
      cursor = page.next;
    } while (cursor !== null);
    return { ids, total: total ?? ids.length };
  }

  trackUrl(id: string): string {
    return `${APPLE_HOSTS.origin}/${this.storefront ?? 'us'}/song/${id}`;
  }

  playlistUrl(id: string, kind: PlaylistKind = 'playlist'): string {
    return kind === 'liked'
      ? `${APPLE_HOSTS.origin}/library/songs`
      : `${APPLE_HOSTS.origin}/library/playlist/${id}`;
  }

  // ---- internals ---------------------------------------------------------

  private async ensureStorefront(): Promise<string> {
    this.storefront ??= await this.fetchStorefront();
    return this.storefront;
  }

  private async fetchStorefront(): Promise<string> {
    const sf = parseStorefront(await this.get(APPLE_PATHS.storefront, 'storefront'));
    if (!sf)
      throw new SypError({
        code: 'EndpointChanged',
        message: 'Could not determine the Apple Music storefront',
        service: 'apple',
      });
    return sf;
  }

  private get(path: string, label: string): Promise<unknown> {
    return this.getUrl(ampUrl(path), label);
  }

  private getUrl(
    url: string,
    label: string,
    opts: { emptyOn404?: boolean } = {},
  ): Promise<unknown> {
    const req: AgentRequest = { url, method: 'GET' };
    return this.request('read', req, (resp) => this.classify(resp, label, 'read', opts), { label });
  }

  /** One add batch with bisecting: some recordings reproducibly fail with 500. */
  private async addBatch(playlistId: string, ids: string[], result: AddResult): Promise<void> {
    try {
      await this.request(
        'write',
        {
          url: ampUrl(APPLE_PATHS.addTracks(playlistId)),
          method: 'POST',
          body: addTracksBody(ids),
        },
        (resp) => this.classify(resp, 'add tracks', 'write'),
        {
          label: 'add tracks',
          retries: 1,
        },
      );
      result.accepted.push(...ids);
    } catch (e) {
      const err = toSypError(e);
      const splittable =
        err.code === 'InvalidInput' || (err.code === 'Network' && err.details?.status === 500);
      if (!splittable) throw err;
      if (ids.length === 1) {
        this.log(`song ${ids[0]} rejected: ${truncate(err.message, 120)}`);
        result.rejected.push(ids[0]!);
        return;
      }
      const mid = Math.ceil(ids.length / 2);
      this.log(`batch of ${ids.length} failed (${truncate(err.message, 80)}), splitting`);
      await this.addBatch(playlistId, ids.slice(0, mid), result);
      await this.addBatch(playlistId, ids.slice(mid), result);
    }
  }

  private classify(
    resp: AgentResponse,
    label: string,
    kind: RequestKind | 'write',
    opts: { emptyOn404?: boolean } = {},
  ): unknown {
    if (resp.status === 404 && opts.emptyOn404) return { data: [] };
    if (resp.status === 429) {
      // No Retry-After on the web-player path; the window is rolling, up to an hour.
      this.pacer.setSlowFactor(2);
      throw new SypError({
        code: 'RateLimited',
        message: `${label}: 429 (Apple Music hourly limit)`,
        service: 'apple',
        retryAfterMs: 15 * 60_000,
      });
    }
    if (resp.status === 401)
      throw new SypError({
        code: 'SessionExpired',
        message: `${label}: 401`,
        service: 'apple',
        retryable: true,
        retryAfterMs: 3000,
      });
    if (resp.status === 403) {
      const msg = parseErrorMessage(safeJson(resp.body)) ?? '';
      const subscription = /subscri|not entitled|unauthorized/i.test(msg) || label === 'account';
      throw new SypError({
        code: subscription ? 'SubscriptionRequired' : 'NotLoggedIn',
        message: `${label}: 403 ${msg}`.trim(),
        service: 'apple',
        retryable: false,
      });
    }
    if (resp.status === 500 && kind === 'write') {
      throw new SypError({
        code: 'InvalidInput',
        message: `${label}: 500 ${parseErrorMessage(safeJson(resp.body)) ?? 'Unable to update tracks'}`,
        service: 'apple',
        retryable: false,
      });
    }
    if (resp.status === 400 || resp.status === 404 || resp.status === 422) {
      throw new SypError({
        code: 'InvalidInput',
        message: `${label}: ${resp.status} ${parseErrorMessage(safeJson(resp.body)) ?? ''}`.trim(),
        service: 'apple',
        retryable: false,
      });
    }
    if (!resp.ok) throw this.statusError(resp, label);
    if (!resp.body) return undefined;
    return this.json(resp, label);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
