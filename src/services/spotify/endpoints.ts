/**
 * Every volatile Spotify value in one place: hosts, GraphQL operation names,
 * persisted-query hashes, page sizes and header names.
 *
 * Hashes rotate with web-player releases (roughly weekly to monthly). The
 * adapter re-discovers them from the loaded bundle on `PersistedQueryNotFound`
 * (see `discoverHashes` in parse.ts), so a stale value here is a slow path,
 * not an outage. Seed values were read from the live web player on
 * 2026-12-21 (web-player 1.3.16). Several operations share one hash: the
 * persisted document holds them all and `operationName` picks one.
 */
export const SPOTIFY_HOSTS = {
  pathfinder: 'https://api-partner.spotify.com/pathfinder/v2/query',
  spclient: 'https://spclient.wg.spotify.com',
  web: 'https://open.spotify.com',
  cdnBundle: /https:\/\/open\.spotifycdn\.com\/cdn\/build\/web-player\/[^"'\s]+\.js/g,
} as const;

export type SpotifyOperation =
  | 'profileAttributes'
  | 'libraryV3'
  | 'fetchLibraryTracks'
  | 'fetchPlaylist'
  | 'fetchPlaylistContents'
  | 'searchTracks'
  | 'addToPlaylist'
  | 'addToLibrary';

export interface OperationSpec {
  kind: 'query' | 'mutation';
  hash: string;
}

export const SPOTIFY_OPERATIONS: Record<SpotifyOperation, OperationSpec> = {
  profileAttributes: {
    kind: 'query',
    hash: '08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0',
  },
  libraryV3: {
    kind: 'query',
    hash: '83c39c86ce0bd2f045ba068154ef1bf7a75483951fa1c7f1bf28a77b9540f38c',
  },
  fetchLibraryTracks: {
    kind: 'query',
    hash: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
  },
  fetchPlaylist: {
    kind: 'query',
    hash: '5c94045b048151be305a86df3e5c339309cbe07082e2f7975dbf14b055b06e6b',
  },
  fetchPlaylistContents: {
    kind: 'query',
    hash: '5c94045b048151be305a86df3e5c339309cbe07082e2f7975dbf14b055b06e6b',
  },
  searchTracks: {
    kind: 'query',
    hash: 'b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751',
  },
  addToPlaylist: {
    kind: 'mutation',
    hash: 'b907ad6b088d5bf7680fa81198996d58398c2d55dfcdf59fcc959e0be98a418a',
  },
  addToLibrary: {
    kind: 'mutation',
    hash: '896ebcb47815681340860d121cb5d494e157e2a78d3950385cd54e0393c67148',
  },
};

export const SPOTIFY_PAGES = {
  library: 50,
  playlist: 200,
  likedTracks: 50,
  search: 10,
  /** Items per addToPlaylist call. The real maximum is unknown; confirm in Phase 0. */
  addBatch: 100,
} as const;

export const SPOTIFY_HEADERS = {
  appPlatform: 'WebPlayer',
} as const;

/** Variables the web player sends with libraryV3 (flattened so folders are expanded). */
export function libraryVariables(offset: number, limit: number): Record<string, unknown> {
  return {
    filters: ['Playlists'],
    order: null,
    textFilter: '',
    features: ['LIKED_SONGS', 'YOUR_EPISODES', 'PRERELEASES'],
    limit,
    offset,
    flatten: true,
    expandedFolders: [],
    folderUri: null,
    includeFoldersWhenFlattening: false,
  };
}

export function playlistVariables(
  uri: string,
  offset: number,
  limit: number,
): Record<string, unknown> {
  return { uri, offset, limit, enableWatchFeedEntrypoint: false };
}

export function searchVariables(term: string, limit: number): Record<string, unknown> {
  return {
    searchTerm: term,
    offset: 0,
    limit,
    numberOfTopResults: 5,
    includeAudiobooks: false,
    includePreReleases: false,
  };
}

export const SPOTIFY_URIS = {
  likedSongs: 'spotify:collection:tracks',
  track: (id: string) => `spotify:track:${id}`,
  playlist: (id: string) => `spotify:playlist:${id}`,
  idOf: (uri: string) => uri.split(':').pop() ?? uri,
  isTrack: (uri: string) => /^spotify:track:[0-9A-Za-z]{22}$/.test(uri),
} as const;

/** Body for `POST /playlist/v2/playlist`, as the web player builds it. */
/**
 * Body for `POST /playlist/v2/playlist`, exactly as the web player's "Create
 * playlist" sends it (captured 2026-12-21). Extra fields such as `info`,
 * `formatAttributes` or `noValue` make the service answer 400.
 */
export function createPlaylistBody(name: string, description?: string): string {
  const values: Record<string, unknown> = { name };
  if (description) values.description = description;
  return JSON.stringify({
    ops: [{ kind: 'UPDATE_LIST_ATTRIBUTES', updateListAttributes: { newAttributes: { values } } }],
  });
}

/**
 * The library ("rootlist") is a playlist-v2 list of its own. The web player
 * files a new playlist into it with one ADD delta; there is no GraphQL
 * mutation for this any more (addItemsToRootlist was gone by 2026-12).
 */
export function rootlistChangesUrl(username: string): string {
  return `${SPOTIFY_HOSTS.spclient}/playlist/v2/user/${encodeURIComponent(username)}/rootlist/changes`;
}

/**
 * Spotify privacy, as the web player sets it (2026-12): a private playlist is
 * created with `base-permission=BLOCKED`; "public" means added to the profile,
 * the `public` attribute of the library entry. Unlisted is neither.
 */
export function createPlaylistUrl(privacy: 'PRIVATE' | 'PUBLIC' | 'UNLISTED'): string {
  const url = `${SPOTIFY_HOSTS.spclient}/playlist/v2/playlist`;
  return privacy === 'PRIVATE' ? `${url}?base-permission=BLOCKED` : url;
}

export function rootlistAddBody(uri: string, now: number = Date.now(), onProfile = false): string {
  return JSON.stringify({
    deltas: [
      {
        ops: [
          {
            kind: 'ADD',
            add: {
              addFirst: true,
              items: [
                {
                  uri,
                  attributes: {
                    timestamp: String(now),
                    ...(onProfile ? { public: true } : {}),
                    formatAttributes: [],
                    availableSignals: [],
                  },
                },
              ],
            },
          },
        ],
        info: { source: { client: 'WEBPLAYER' } },
      },
    ],
    wantResultingRevisions: false,
    wantSyncResult: false,
    nonces: [],
  });
}
