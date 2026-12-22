import { SypError, toSypError } from '@/core/errors';
import type { TrackQuery } from '@/core/matching';
import type { Candidate, PlaylistKind, PlaylistRef, PlaylistSummary, Session } from '@/core/model';
import type { RequestKind } from '@/core/throttle';
import { truncate } from '@/core/util';
import type { AgentResponse } from '@/rpc/agent-protocol';
import { BaseAdapter, ExtensionTransport, PageTransport, type AdapterContext } from '../base';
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
  AMAZON_HOSTS,
  AMAZON_LIKE_STATES,
  AMAZON_LIMITS,
  AMAZON_QUERIES,
  AMAZON_SEARCH_FIELDS,
  playlistUrl,
  trackUrl,
  type AmazonQueryKey,
} from './endpoints';
import type { AmazonSessionInfo } from './page-agent';
import {
  gqlErrors,
  parseAppended,
  parseCreated,
  parseLikeSet,
  parseLikedTracks,
  parsePlaylistTracks,
  parsePlaylists,
  parseSearch,
} from './parse';

export type AmazonTransportMode = 'page' | 'extension';

export class AmazonAdapter extends BaseAdapter implements ServiceAdapter {
  readonly id = 'amazon' as const;
  readonly name = 'Amazon Music';
  readonly isrcLookup = true;
  readonly capabilities: Capabilities = {
    readPlaylists: true,
    readLiked: true,
    writePlaylists: true,
    writeLiked: true,
    isrcLookup: true,
    isrcBatch: 1,
    maxAddBatch: AMAZON_LIMITS.addBatch,
    isrcOnRead: 'yes',
    experimental: true,
  };
  readonly limits: ServiceLimits = {
    readGapMs: 800,
    writeGapMs: 2500,
    createGapMs: 10_000,
    jitterMs: 1500,
  };

  private host: string = AMAZON_HOSTS.home;
  private mode: AmazonTransportMode;

  constructor(ctx: AdapterContext = {}, mode: AmazonTransportMode = 'page') {
    super('amazon', ctx);
    this.mode = mode;
    this.transport = this.makeTransport(mode);
  }

  private makeTransport(mode: AmazonTransportMode) {
    return mode === 'page'
      ? new PageTransport('amazon', this.tabs)
      : new ExtensionTransport(() => this.agent<Record<string, string>>('authHeaders'));
  }

  async getSession(): Promise<Session> {
    const info = await this.agent<AmazonSessionInfo>('session');
    if (!info.hasAccessToken)
      throw new SypError({
        code: 'NotLoggedIn',
        message: 'Not logged in to Amazon Music',
        service: 'amazon',
      });
    if (!info.hasDevice)
      throw new SypError({
        code: 'EndpointChanged',
        message: 'Amazon Music session has no device identity',
        service: 'amazon',
      });
    this.host = info.host || AMAZON_HOSTS.home;
    await this.gql('session', {}, 'read');
    return {
      loggedIn: true,
      userId: info.customerId,
      region: info.musicTerritory,
      details: {
        marketplaceId: info.marketplaceId,
        siteRegion: info.siteRegion,
        host: this.host,
        transport: this.mode,
      },
    };
  }

  async *listPlaylists(): AsyncIterable<PlaylistSummary> {
    yield {
      service: 'amazon',
      id: 'liked',
      name: 'Liked Songs',
      kind: 'liked',
      owned: true,
      url: `${this.host}/my/songs`,
    };
    let cursor: string | null = null;
    for (;;) {
      const page = parsePlaylists(
        await this.gql('playlists', { cursor, limit: AMAZON_LIMITS.pageSize }, 'read'),
        this.host,
        cursor,
      );
      for (const p of page.items) yield p;
      if (!page.next) break;
      cursor = page.next;
    }
  }

  async readTracks(ref: PlaylistRef, cursor: string | null): Promise<ReadPage> {
    if (ref.kind === 'liked') {
      const page = parseLikedTracks(
        await this.gql('likedTracks', { cursor, limit: AMAZON_LIMITS.pageSize }, 'read'),
        cursor,
      );
      return { tracks: page.items, next: page.next ?? null };
    }
    const page = parsePlaylistTracks(
      await this.gql(
        'playlistTracks',
        { id: ref.id, cursor, limit: AMAZON_LIMITS.pageSize },
        'read',
      ),
      cursor,
    );
    return { tracks: page.items, next: page.next ?? null, total: page.total };
  }

  async search(q: TrackQuery): Promise<Candidate[]> {
    return parseSearch(
      await this.gql('search', { field: AMAZON_SEARCH_FIELDS.text, query: q.text }, 'read'),
      this.host,
    ).slice(0, AMAZON_LIMITS.searchLimit);
  }

  async findByIsrc(isrcs: string[]): Promise<Map<string, Candidate[]>> {
    const out = new Map<string, Candidate[]>();
    for (const isrc of isrcs) {
      const hits = parseSearch(
        await this.gql('search', { field: AMAZON_SEARCH_FIELDS.isrc, query: isrc }, 'read'),
        this.host,
      );
      out.set(
        isrc,
        hits.filter((h) => (h.isrc ?? '').toUpperCase() === isrc.toUpperCase()),
      );
    }
    return out;
  }

  async createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist> {
    const variables: Record<string, unknown> = {
      title: p.name,
      description: p.description ?? '',
      visibility: p.privacy === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE',
    };
    if (p.trackIds?.length) variables.trackAsins = p.trackIds;
    const created = parseCreated(await this.gql('createPlaylist', variables, 'create'));
    return { id: created.id, name: created.title ?? p.name, url: this.playlistUrl(created.id) };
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
    for (const trackId of ids) {
      try {
        if (
          !parseLikeSet(
            await this.gql('setLike', { trackId, likeState: AMAZON_LIKE_STATES.like }, 'write'),
          )
        )
          throw new SypError({
            code: 'InvalidInput',
            message: 'setTrackLikeState returned null',
            service: 'amazon',
          });
        result.accepted.push(trackId);
      } catch (e) {
        const err = toSypError(e);
        if (err.code !== 'InvalidInput') throw err;
        result.rejected.push(trackId);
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
      for (const t of page.tracks) if (t.ids.amazon) ids.push(t.ids.amazon);
      cursor = page.next;
    } while (cursor !== null);
    return { ids, total: total ?? ids.length };
  }

  trackUrl(id: string): string {
    return trackUrl(this.host, id);
  }

  playlistUrl(id: string, kind: PlaylistKind = 'playlist'): string {
    return kind === 'liked' ? `${this.host}/my/songs` : playlistUrl(this.host, id);
  }

  // ---- internals ---------------------------------------------------------

  private async addBatch(playlistId: string, ids: string[], result: AddResult): Promise<void> {
    try {
      const ok = parseAppended(
        await this.gql(
          'appendTracks',
          { playlistId, trackIds: ids, rejectDuplicates: true },
          'write',
        ),
      );
      if (!ok)
        throw new SypError({
          code: 'InvalidInput',
          message: 'appendTracks returned no playlist',
          service: 'amazon',
          retryable: false,
        });
      result.accepted.push(...ids);
    } catch (e) {
      const err = toSypError(e);
      if (err.code !== 'InvalidInput') throw err;
      if (ids.length === 1) {
        this.log(`track ${ids[0]} rejected: ${truncate(err.message, 120)}`);
        result.rejected.push(ids[0]!);
        return;
      }
      const mid = Math.ceil(ids.length / 2);
      this.log(`batch of ${ids.length} failed (${truncate(err.message, 80)}), splitting`);
      await this.addBatch(playlistId, ids.slice(0, mid), result);
      await this.addBatch(playlistId, ids.slice(mid), result);
    }
  }

  private async gql(
    key: AmazonQueryKey,
    variables: Record<string, unknown>,
    kind: RequestKind,
  ): Promise<unknown> {
    const op = AMAZON_QUERIES[key];
    const body = JSON.stringify({ operationName: op.name, query: op.query, variables });
    const run = () =>
      this.request(
        kind,
        { url: AMAZON_HOSTS.gql, method: 'POST', body },
        (resp: AgentResponse) => this.classify(resp, op.name, kind),
        { label: op.name },
      );
    try {
      return await run();
    } catch (e) {
      const err = toSypError(e);
      // A CORS refusal from the page shows up as a network error. The GraphQL
      // host authenticates with a header token, so retry from the extension origin.
      if (err.code === 'Network' && this.mode === 'page' && kind === 'read') {
        this.log('page transport failed, switching to the extension transport');
        this.mode = 'extension';
        this.transport = this.makeTransport('extension');
        return run();
      }
      throw err;
    }
  }

  private classify(resp: AgentResponse, label: string, kind: RequestKind): unknown {
    if (resp.status === 401 || resp.status === 403) {
      throw new SypError({
        code: 'SessionExpired',
        message: `${label}: ${resp.status}`,
        service: 'amazon',
        retryable: false,
      });
    }
    if (resp.status === 429)
      throw new SypError({
        code: 'RateLimited',
        message: `${label}: 429`,
        service: 'amazon',
        retryAfterMs: 30_000,
      });
    if (!resp.ok) throw this.statusError(resp, label);
    const json = this.json(resp, label);
    const errors = gqlErrors(json);
    if (errors.messages.length > 0) {
      if (errors.unauthorized)
        throw new SypError({
          code: 'SessionExpired',
          message: `${label}: ${errors.messages[0]}`,
          service: 'amazon',
          retryable: false,
        });
      throw new SypError({
        code: kind === 'read' ? 'EndpointChanged' : 'InvalidInput',
        message: `${label}: ${truncate(errors.messages.join(' | '), 200)}`,
        service: 'amazon',
        retryable: false,
      });
    }
    return json;
  }
}
