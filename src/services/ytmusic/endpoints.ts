/**
 * Every volatile YouTube Music (InnerTube) value in one place. Request and
 * response shapes follow ytmusicapi (MIT), which we credit in the README.
 * The client version and context always come from the page's own `ytcfg`.
 */
export const YTM_HOSTS = {
  origin: 'https://music.youtube.com',
  api: 'https://music.youtube.com/youtubei/v1/',
  /** The web client sends this query string. */
  params: '?prettyPrint=false',
} as const;

export const YTM_ENDPOINTS = {
  browse: 'browse',
  search: 'search',
  playlistCreate: 'playlist/create',
  editPlaylist: 'browse/edit_playlist',
  like: 'like/like',
} as const;

export const YTM_BROWSE = {
  libraryPlaylists: 'FEmusic_liked_playlists',
  likedMusic: 'LM',
  playlistPrefix: 'VL',
  albumPrefix: 'MPRE',
} as const;

/** Search filters: "EgWKAQ" + type + "AWoMEA4QChADEAQQCRAF" (ytmusicapi get_search_params). */
export const YTM_SEARCH_PARAMS = {
  songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF',
  videos: 'EgWKAQIQAWoMEA4QChADEAQQCRAF',
  albums: 'EgWKAQIYAWoMEA4QChADEAQQCRAF',
} as const;

export const YTM_LIMITS = {
  /** Items per edit_playlist call. 101 was tested by others; the documented max is unknown. */
  addBatch: 100,
  /** "Maximum playlist size exceeded" above this. */
  maxPlaylistSize: 5000,
  /** First edits after a create may 409/400 for about 20s. */
  settleRetries: 8,
  settleGapMs: 5000,
} as const;

export const YTM_CLIENT_NAME_ID = '67'; // WEB_REMIX

export const YTM_VIDEO_TYPES: Record<string, 'song' | 'video' | 'upload'> = {
  MUSIC_VIDEO_TYPE_ATV: 'song',
  MUSIC_VIDEO_TYPE_OMV: 'video',
  MUSIC_VIDEO_TYPE_UGC: 'upload',
  MUSIC_VIDEO_TYPE_OFFICIAL_SOURCE_MUSIC: 'video',
};

export type YtmPrivacy = 'PRIVATE' | 'PUBLIC' | 'UNLISTED';

/** YouTube Music crashes on these characters in titles. */
export function sanitizeTitle(title: string): string {
  return title.replace(/[<>]/g, '').trim() || 'Playlist';
}

export function stripHtml(s: string | undefined): string | undefined {
  return s?.replace(/<[^>]*>/g, '').trim() || undefined;
}
