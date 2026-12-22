/**
 * Pure parsers for InnerTube responses, ported from ytmusicapi's shapes.
 * They use tolerant deep searches so small layout changes do not break reads.
 */
import { SypError } from '@/core/errors';
import type { AlbumCandidate } from '@/core/matching';
import type { Candidate, PlaylistSummary, Track } from '@/core/model';
import { asArray, asString, get, isRecord, parseClock } from '@/core/util';
import { YTM_BROWSE, YTM_VIDEO_TYPES } from './endpoints';

const MRLIR = 'musicResponsiveListItemRenderer';
const MTRIR = 'musicTwoRowItemRenderer';

/** Depth-first search for the first object under `key`. */
export function findKey(root: unknown, key: string, maxDepth = 25): unknown {
  const stack: { node: unknown; depth: number }[] = [{ node: root, depth: 0 }];
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    if (depth > maxDepth) continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push({ node: node[i], depth: depth + 1 });
    } else if (isRecord(node)) {
      if (key in node) return node[key];
      const entries = Object.entries(node);
      for (let i = entries.length - 1; i >= 0; i--)
        stack.push({ node: entries[i]![1], depth: depth + 1 });
    }
  }
  return undefined;
}

/** All objects under `key`, in document order. */
export function findAllKeys(root: unknown, key: string, maxDepth = 25): unknown[] {
  const out: unknown[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > maxDepth) return;
    if (Array.isArray(node)) for (const n of node) walk(n, depth + 1);
    else if (isRecord(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (k === key) out.push(v);
        else walk(v, depth + 1);
      }
    }
  };
  walk(root, 0);
  return out;
}

function runsText(runs: unknown): string {
  return asArray(runs)
    .map((r) => asString(get(r, 'text')) ?? '')
    .join('');
}

function flexRuns(item: unknown, index: number): unknown[] {
  return asArray(
    get(item, 'flexColumns', index, 'musicResponsiveListItemFlexColumnRenderer', 'text', 'runs'),
  );
}

const DURATION_RE = /^(\d+:)*\d+:\d+$/;

interface RunInfo {
  artists: string[];
  album?: { name: string; id?: string };
  durationMs?: number;
  year?: string;
}

/** Separator runs between artists and fields, in the languages YouTube Music commonly uses. */
const SEPARATOR_RE =
  /^(•|·|&|,|、|\/|\+|and|x|×|e|y|und|et|en|i|og|och|feat\.?|ft\.?|with|vs\.?)$/i;

/**
 * Classify subtitle runs ("Artist • Album • 3:45"), skipping separators.
 * YouTube alternates entity and separator runs ("A1", " & ", "A2", " • ", …),
 * so unlinked odd-indexed runs are separators in any UI language
 * (the same rule as ytmusicapi's parse_song_runs).
 */
export function parseSongRuns(runs: unknown[]): RunInfo {
  const info: RunInfo = { artists: [] };
  for (const [i, run] of runs.entries()) {
    const text = asString(get(run, 'text'));
    if (!text || text.trim() === '') continue;
    const browseId = asString(get(run, 'navigationEndpoint', 'browseEndpoint', 'browseId'));
    if (!browseId && (i % 2 === 1 || SEPARATOR_RE.test(text.trim()))) continue;
    const pageType = asString(
      get(
        run,
        'navigationEndpoint',
        'browseEndpoint',
        'browseEndpointContextSupportedConfigs',
        'browseEndpointContextMusicConfig',
        'pageType',
      ),
    );
    if (browseId) {
      if (browseId.startsWith(YTM_BROWSE.albumPrefix) || pageType === 'MUSIC_PAGE_TYPE_ALBUM')
        info.album = { name: text, id: browseId };
      else info.artists.push(text);
      continue;
    }
    if (DURATION_RE.test(text.trim())) {
      info.durationMs = parseClock(text.trim());
      continue;
    }
    if (/^\d{4}$/.test(text.trim())) {
      info.year = text.trim();
      continue;
    }
    if (/^(song|video|album|single|ep|playlist|artist|episode|podcast|profile)$/i.test(text.trim()))
      continue;
    if (/\d/.test(text) && /(views|plays|visualizaciones|aufrufe|vues|回|次)/i.test(text)) continue;
    info.artists.push(text.trim());
  }
  return info;
}

export interface YtmItem {
  videoId?: string;
  setVideoId?: string;
  title: string;
  artists: string[];
  album?: { name: string; id?: string };
  durationMs?: number;
  explicit: boolean;
  available: boolean;
  kind?: 'song' | 'video' | 'upload';
}

function videoTypeOf(item: unknown): 'song' | 'video' | 'upload' | undefined {
  const fromMenu = asString(
    get(
      item,
      'menu',
      'menuRenderer',
      'items',
      0,
      'menuNavigationItemRenderer',
      'navigationEndpoint',
      'watchEndpoint',
      'watchEndpointMusicSupportedConfigs',
      'watchEndpointMusicConfig',
      'musicVideoType',
    ),
  );
  const fromPlay = asString(
    get(
      item,
      'overlay',
      'musicItemThumbnailOverlayRenderer',
      'content',
      'musicPlayButtonRenderer',
      'playNavigationEndpoint',
      'watchEndpoint',
      'watchEndpointMusicSupportedConfigs',
      'watchEndpointMusicConfig',
      'musicVideoType',
    ),
  );
  const t = fromPlay ?? fromMenu;
  return t ? YTM_VIDEO_TYPES[t] : undefined;
}

/** Parse one musicResponsiveListItemRenderer from a playlist, album or search shelf. */
export function parseListItem(
  item: unknown,
  opts: { isAlbum?: boolean } = {},
): YtmItem | undefined {
  if (!isRecord(item)) return undefined;
  let videoId = asString(
    get(
      item,
      'overlay',
      'musicItemThumbnailOverlayRenderer',
      'content',
      'musicPlayButtonRenderer',
      'playNavigationEndpoint',
      'watchEndpoint',
      'videoId',
    ),
  );
  let setVideoId: string | undefined;
  for (const m of asArray(get(item, 'menu', 'menuRenderer', 'items'))) {
    const edit = get(m, 'menuServiceItemRenderer', 'serviceEndpoint', 'playlistEditEndpoint');
    if (edit) {
      setVideoId = asString(get(edit, 'actions', 0, 'setVideoId'));
      videoId ??= asString(get(edit, 'actions', 0, 'removedVideoId'));
    }
  }
  const title = runsText(flexRuns(item, 0)).trim();
  if (!title || title === 'Song deleted') return undefined;
  if (!videoId)
    videoId = asString(get(flexRuns(item, 0)[0], 'navigationEndpoint', 'watchEndpoint', 'videoId'));

  const available =
    get(item, 'musicItemRendererDisplayPolicy') !== 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT';
  // Flex columns 1..n carry artists / album / duration in some order.
  const info: RunInfo = { artists: [] };
  const cols = asArray(get(item, 'flexColumns')).length;
  for (let i = 1; i < cols; i++) {
    const part = parseSongRuns(flexRuns(item, i));
    info.artists.push(...part.artists);
    info.album ??= part.album;
    info.durationMs ??= part.durationMs;
  }
  if (opts.isAlbum && !info.album) info.album = undefined;
  const fixed = get(item, 'fixedColumns', 0, 'musicResponsiveListItemFixedColumnRenderer', 'text');
  const fixedText = asString(get(fixed, 'simpleText')) ?? runsText(get(fixed, 'runs'));
  if (fixedText && DURATION_RE.test(fixedText.trim()))
    info.durationMs = parseClock(fixedText.trim());

  const explicit = asArray(get(item, 'badges')).some((b) =>
    /explicit/i.test(
      asString(
        get(b, 'musicInlineBadgeRenderer', 'accessibilityData', 'accessibilityData', 'label'),
      ) ?? '',
    ),
  );
  return {
    videoId,
    setVideoId,
    title,
    artists: info.artists,
    album: info.album,
    durationMs: info.durationMs,
    explicit,
    available,
    kind: videoTypeOf(item),
  };
}

export function itemToTrack(it: YtmItem): Track {
  return {
    title: it.title,
    artists: it.artists.length ? it.artists : ['Unknown Artist'],
    album: it.album?.name,
    durationMs: it.durationMs,
    explicit: it.explicit,
    ids: it.videoId ? { ytmusic: it.videoId } : {},
  };
}

export function itemToCandidate(it: YtmItem): Candidate | undefined {
  if (!it.videoId) return undefined;
  return {
    id: it.videoId,
    title: it.title,
    artists: it.artists,
    album: it.album?.name,
    durationMs: it.durationMs,
    explicit: it.explicit,
    kind: it.kind ?? 'song',
    available: it.available,
    url: `https://music.youtube.com/watch?v=${it.videoId}`,
  };
}

/** Continuation token after a list of shelf contents (2025 style). */
export function continuationToken(contents: unknown[]): string | undefined {
  const last = contents[contents.length - 1];
  const direct = asString(
    get(last, 'continuationItemRenderer', 'continuationEndpoint', 'continuationCommand', 'token'),
  );
  if (direct) return direct;
  for (const cmd of asArray(
    get(
      last,
      'continuationItemRenderer',
      'continuationEndpoint',
      'commandExecutorCommand',
      'commands',
    ),
  )) {
    const token = asString(get(cmd, 'continuationCommand', 'token'));
    if (token) return token;
  }
  return undefined;
}

export interface PlaylistPage {
  title?: string;
  description?: string;
  owned: boolean;
  trackCount?: number;
  items: YtmItem[];
  continuation?: string;
}

/**
 * Whether YouTube Music treated the request as signed in. A session it does
 * not accept still gets a 200, so this flag is the only reliable signal.
 * Undefined when the response does not carry it.
 */
export function signedIn(json: unknown): boolean | undefined {
  for (const s of asArray(get(json, 'responseContext', 'serviceTrackingParams'))) {
    for (const p of asArray(get(s, 'params'))) {
      if (get(p, 'key') === 'logged_in') return get(p, 'value') === '1';
    }
  }
  return undefined;
}

export function parsePlaylistBrowse(json: unknown): PlaylistPage {
  const header =
    findKey(json, 'musicResponsiveHeaderRenderer') ?? findKey(json, 'musicDetailHeaderRenderer');
  const owned = findKey(json, 'musicEditablePlaylistDetailHeaderRenderer') !== undefined;
  const shelf = findKey(json, 'musicPlaylistShelfRenderer') ?? findKey(json, 'musicShelfRenderer');
  if (!isRecord(shelf) && !header) {
    // A playlist this session may not see is not an HTTP error: YouTube Music
    // answers 200 with an empty page, without any `contents`.
    if (get(json, 'contents') === undefined)
      throw new SypError({
        code: 'NotFound',
        message:
          'YouTube Music did not return this playlist. It may be deleted, or private to a different account than the one open in the YouTube Music tab.',
        service: 'ytmusic',
        details: { signedIn: signedIn(json) },
      });
    throw new SypError({
      code: 'EndpointChanged',
      message: 'browse playlist: unexpected shape',
      service: 'ytmusic',
      details: { signedIn: signedIn(json), contents: Object.keys(get(json, 'contents') ?? {}) },
    });
  }
  const contents = asArray(get(shelf, 'contents'));
  const items: YtmItem[] = [];
  for (const c of contents) {
    const parsed = parseListItem(get(c, MRLIR));
    if (parsed) items.push(parsed);
  }
  let trackCount: number | undefined;
  const second = asArray(get(header, 'secondSubtitle', 'runs'));
  for (const r of second) {
    const m = /(\d[\d,.\s]*)\s*(songs?|tracks?|titres?|canciones|brani|titel|曲)/i.exec(
      asString(get(r, 'text')) ?? '',
    );
    if (m?.[1]) trackCount = Number(m[1].replace(/[^\d]/g, ''));
  }
  return {
    title: runsText(get(header, 'title', 'runs')) || undefined,
    description:
      runsText(get(findKey(header, 'musicDescriptionShelfRenderer'), 'description', 'runs')) ||
      undefined,
    owned,
    trackCount,
    items,
    continuation: continuationToken(contents),
  };
}

export function parseContinuation(json: unknown): { items: YtmItem[]; continuation?: string } {
  const contents = asArray(
    get(json, 'onResponseReceivedActions', 0, 'appendContinuationItemsAction', 'continuationItems'),
  );
  const items: YtmItem[] = [];
  for (const c of contents) {
    const parsed = parseListItem(get(c, MRLIR));
    if (parsed) items.push(parsed);
  }
  return { items, continuation: continuationToken(contents) };
}

export interface LibraryPage {
  playlists: PlaylistSummary[];
  continuation?: string;
}

function parseGridPlaylist(data: unknown): PlaylistSummary | undefined {
  const browseId = asString(
    get(data, 'title', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId'),
  );
  if (!browseId || !browseId.startsWith(YTM_BROWSE.playlistPrefix)) return undefined;
  const id = browseId.slice(2);
  if (id === YTM_BROWSE.likedMusic) return undefined;
  const title = runsText(get(data, 'title', 'runs')) || 'Untitled';
  const subtitle = runsText(get(data, 'subtitle', 'runs'));
  const countMatch = /(\d[\d,.\s]*)\s*(songs?|tracks?|titres?|canciones|brani|titel|曲)/i.exec(
    subtitle,
  );
  const owned = asArray(get(data, 'menu', 'menuRenderer', 'items')).some(
    (m) =>
      asString(
        get(
          m,
          'menuNavigationItemRenderer',
          'navigationEndpoint',
          'playlistEditorEndpoint',
          'playlistId',
        ),
      ) === id,
  );
  return {
    service: 'ytmusic',
    id,
    name: title,
    kind: 'playlist',
    owned,
    trackCount: countMatch?.[1] ? Number(countMatch[1].replace(/[^\d]/g, '')) : undefined,
    url: `https://music.youtube.com/playlist?list=${id}`,
  };
}

export function parseLibraryPlaylists(json: unknown): LibraryPage {
  const grid = findKey(json, 'gridRenderer') ?? findKey(json, 'gridContinuation');
  if (!isRecord(grid)) {
    // An empty library has no grid at all.
    if (
      findKey(json, 'sectionListRenderer') !== undefined ||
      findKey(json, 'continuationContents') !== undefined
    )
      return { playlists: [] };
    throw new SypError({
      code: 'EndpointChanged',
      message: 'library playlists: unexpected shape',
      service: 'ytmusic',
    });
  }
  const playlists: PlaylistSummary[] = [];
  for (const it of asArray(grid.items)) {
    const p = parseGridPlaylist(get(it, MTRIR));
    if (p) playlists.push(p);
  }
  const continuation = asString(
    get(grid, 'continuations', 0, 'nextContinuationData', 'continuation'),
  );
  return { playlists, continuation };
}

export function parseSearchItems(json: unknown): YtmItem[] {
  const shelves = findAllKeys(json, 'musicShelfRenderer');
  const items: YtmItem[] = [];
  for (const shelf of shelves) {
    for (const c of asArray(get(shelf, 'contents'))) {
      const parsed = parseListItem(get(c, MRLIR));
      if (parsed?.videoId) items.push(parsed);
    }
  }
  // Also the continuation-style shelf used by filtered searches.
  for (const c of asArray(
    get(json, 'continuationContents', 'musicShelfContinuation', 'contents'),
  )) {
    const parsed = parseListItem(get(c, MRLIR));
    if (parsed?.videoId) items.push(parsed);
  }
  return items;
}

export function parseAlbumSearch(json: unknown): AlbumCandidate[] {
  const out: AlbumCandidate[] = [];
  for (const shelf of findAllKeys(json, 'musicShelfRenderer')) {
    for (const c of asArray(get(shelf, 'contents'))) {
      const item = get(c, MRLIR);
      const browseId = asString(get(item, 'navigationEndpoint', 'browseEndpoint', 'browseId'));
      if (!browseId || !browseId.startsWith(YTM_BROWSE.albumPrefix)) continue;
      const title = runsText(flexRuns(item, 0)).trim();
      const info = parseSongRuns(flexRuns(item, 1));
      out.push({ id: browseId, title, artists: info.artists, year: info.year });
    }
  }
  return out;
}

export interface AlbumPage {
  title: string;
  artists: string[];
  tracks: YtmItem[];
}

export function parseAlbumBrowse(json: unknown): AlbumPage {
  const header =
    findKey(json, 'musicResponsiveHeaderRenderer') ?? findKey(json, 'musicDetailHeaderRenderer');
  const title = runsText(get(header, 'title', 'runs')).trim();
  if (!title)
    throw new SypError({
      code: 'EndpointChanged',
      message: 'browse album: unexpected shape',
      service: 'ytmusic',
    });
  const strap = asArray(get(header, 'straplineTextOne', 'runs'));
  const artists = strap.length
    ? parseSongRuns(strap).artists
    : parseSongRuns(asArray(get(header, 'subtitle', 'runs'))).artists;
  const shelf = findKey(json, 'musicShelfRenderer');
  const tracks: YtmItem[] = [];
  for (const c of asArray(get(shelf, 'contents'))) {
    const parsed = parseListItem(get(c, MRLIR), { isAlbum: true });
    if (!parsed) continue;
    parsed.album = { name: title };
    if (parsed.artists.length === 0) parsed.artists = artists;
    parsed.kind ??= 'song';
    tracks.push(parsed);
  }
  return { title, artists, tracks };
}

export type CreateOutcome =
  { ok: true; playlistId: string } | { ok: false; gated: boolean; message: string };

export function parseCreateResponse(json: unknown): CreateOutcome {
  const id = asString(get(json, 'playlistId'));
  if (id) return { ok: true, playlistId: id };
  const gated =
    findKey(json, 'showEngagementPanelEndpoint') !== undefined ||
    /too many playlists|creating too many/i.test(JSON.stringify(json ?? '').slice(0, 5000));
  const message =
    asString(get(json, 'error', 'message')) ??
    (gated
      ? 'playlist creation is temporarily gated for this account'
      : 'no playlistId in response');
  return { ok: false, gated, message };
}

export interface EditOutcome {
  succeeded: boolean;
  status?: string;
  message?: string;
  /** From playlistEditResults: videoId → setVideoId. */
  added: Record<string, string>;
}

export function parseEditResponse(json: unknown): EditOutcome {
  const status = asString(get(json, 'status'));
  const added: Record<string, string> = {};
  for (const r of asArray(get(json, 'playlistEditResults'))) {
    const d = get(r, 'playlistEditVideoAddedResultData');
    const v = asString(get(d, 'videoId'));
    const s = asString(get(d, 'setVideoId'));
    if (v && s) added[v] = s;
  }
  return {
    succeeded: status !== undefined && /SUCCEEDED/.test(status),
    status,
    message: asString(get(json, 'error', 'message')),
    added,
  };
}
