/**
 * Every volatile Amazon Music value in one place. SYP uses the GraphQL route
 * (gql.music.amazon.dev) the web player's own client talks to, authenticated
 * with the session material from `window.amznMusic.appConfig`.
 *
 * Confidence is low: none of this is confirmed with a logged-in account yet
 * (Phase 0). Operations and shapes follow songmirror's working client.
 */
export const AMAZON_HOSTS = {
  gql: 'https://gql.music.amazon.dev',
  home: 'https://music.amazon.com',
} as const;

/** Public identifier of the first-party web client, embedded in its bundle. Not a secret. */
export const AMAZON_WEB_API_KEY = 'amzn1.application.e1dc16675f9f4c78b31927d5bfd5c229';

export const AMAZON_LIMITS = {
  pageSize: 100,
  /** Unknown; songmirror appends one at a time. Keep batches small until Phase 0 says otherwise. */
  addBatch: 25,
  searchLimit: 20,
} as const;

export const AMAZON_SEARCH_FIELDS = { text: 'name', isrc: 'isrc' } as const;
export const AMAZON_LIKE_STATES = { like: 'LIKE', neutral: 'NEUTRAL' } as const;

const TRACK_FIELDS = `
  id
  title
  isrc
  duration
  album { id title }
  contributingArtists { edges { role node { id name } } }`;

export const AMAZON_QUERIES = {
  session: {
    name: 'SypAmazonSession',
    query: `query SypAmazonSession { user { id } }`,
  },
  playlists: {
    name: 'SypAmazonPlaylists',
    query: `query SypAmazonPlaylists($cursor: String, $limit: Float!) {
  user {
    playlists(roleFilter: OWNER, sortBy: "RECENTLY_UPDATED", cursor: $cursor, limit: $limit) {
      edges { node { id title description visibility trackCount lastModifiedDate } }
      pageInfo { hasNextPage token }
    }
  }
}`,
  },
  playlistTracks: {
    name: 'SypAmazonPlaylistTracks',
    query: `query SypAmazonPlaylistTracks($id: String!, $cursor: String, $limit: Float!) {
  playlist(id: $id) {
    id
    title
    trackCount
    tracks(limit: $limit, cursor: $cursor) {
      edges { cursor itemId node {${TRACK_FIELDS} } }
      pageInfo { hasNextPage token }
    }
  }
}`,
  },
  likedTracks: {
    name: 'SypAmazonLikedTracks',
    query: `query SypAmazonLikedTracks($cursor: String, $limit: Float!) {
  user {
    tracks(limit: $limit, cursor: $cursor) {
      edges { likeState node {${TRACK_FIELDS} } }
      pageInfo { hasNextPage token }
    }
  }
}`,
  },
  search: {
    name: 'SypAmazonSearchTracks',
    query: `query SypAmazonSearchTracks($field: String!, $query: String!) {
  searchTracks(searchOptions: { searchFilters: [{ field: $field, query: $query }] }) {
    edges { node {${TRACK_FIELDS} } }
    edgeCount
  }
}`,
  },
  createPlaylist: {
    name: 'SypAmazonCreatePlaylist',
    query: `mutation SypAmazonCreatePlaylist($title: String!, $description: String, $visibility: String, $trackAsins: [String]) {
  createPlaylist(title: $title, description: $description, visibility: $visibility, trackAsins: $trackAsins) {
    id title description visibility trackCount
  }
}`,
  },
  appendTracks: {
    name: 'SypAmazonAppendTracks',
    query: `mutation SypAmazonAppendTracks($playlistId: String!, $trackIds: [String!]!, $rejectDuplicates: Boolean!) {
  appendTracks(playlistId: $playlistId, trackIds: $trackIds, rejectDuplicateTracks: $rejectDuplicates) { id }
}`,
  },
  setLike: {
    name: 'SypAmazonSetTrackLikeState',
    query: `mutation SypAmazonSetTrackLikeState($trackId: String!, $likeState: String!) {
  setTrackLikeState(trackId: $trackId, likeState: $likeState) { __typename }
}`,
  },
} as const;

export type AmazonQueryKey = keyof typeof AMAZON_QUERIES;

export function trackUrl(host: string, asin: string): string {
  return `${host}/tracks/${asin}`;
}

export function playlistUrl(host: string, id: string): string {
  return `${host}/user-playlists/${id}`;
}
