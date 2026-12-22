import type { ServiceId } from '@/services/hosts';

export type { ServiceId };
export { SERVICE_IDS } from '@/services/hosts';

/** Human-readable service names, used as plain text only (nominative use). */
export const SERVICE_NAMES: Record<ServiceId, string> = {
  spotify: 'Spotify',
  ytmusic: 'YouTube Music',
  apple: 'Apple Music',
  amazon: 'Amazon Music',
};

/** A track as SYP understands it, independent of any service. */
export interface Track {
  title: string;
  /** All credited artists, in order. Never empty for a usable track. */
  artists: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  explicit?: boolean;
  /** Native IDs we know for this recording, keyed by service. */
  ids: Partial<Record<ServiceId, string>>;
  /** ISO-8601, when the source exposes it. */
  addedAt?: string;
  /** Free-form extra data a source wants to keep (never required). */
  extra?: Record<string, unknown>;
}

export type PlaylistKind = 'playlist' | 'liked';

export interface PlaylistSource {
  service: ServiceId;
  id: string;
  url?: string;
}

export interface Playlist {
  name: string;
  description?: string;
  kind: PlaylistKind;
  source?: PlaylistSource;
  tracks: Track[];
}

/** A playlist as listed by a service, before its tracks are read. */
export interface PlaylistSummary {
  service: ServiceId;
  id: string;
  name: string;
  kind: PlaylistKind;
  trackCount?: number;
  /** Whether the current user can add tracks to it. */
  owned: boolean;
  url?: string;
  description?: string;
}

export interface PlaylistRef {
  service: ServiceId;
  id: string;
  kind: PlaylistKind;
}

/** A search hit on a destination service, before scoring. */
export interface Candidate {
  id: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  explicit?: boolean;
  url?: string;
  /** Song (official audio), video (official music video) or upload (user content). */
  kind?: 'song' | 'video' | 'upload';
  available?: boolean;
}

export interface ScoredCandidate {
  candidate: Candidate;
  score: number;
  breakdown: ScoreBreakdown;
}

export interface ScoreBreakdown {
  title: number;
  artists: number;
  duration: number;
  album: number;
  versionPenalty: number;
  explicitPenalty: number;
  kindAdjust: number;
  isrc: boolean;
}

export type MatchStatus =
  | 'native' // the track already carries an ID on the destination
  | 'cached' // a previous job matched it
  | 'isrc' // exact ISRC lookup
  | 'auto' // metadata match above the auto threshold
  | 'review' // needs a human
  | 'manual' // picked by the user in the review step
  | 'skipped' // the user chose to skip it
  | 'unmatched' // nothing good enough
  | 'error'; // the lookup itself failed (retry later)

export interface MatchResult {
  status: MatchStatus;
  chosen?: Candidate;
  score?: number;
  candidates: ScoredCandidate[];
  queries: string[];
  error?: string;
}

export interface Session {
  loggedIn: boolean;
  /** Display name or handle, if known. */
  user?: string;
  /** User ID the service uses internally, when writes need it. */
  userId?: string;
  /** Market, storefront or territory. */
  region?: string;
  /** Whether the account has an active subscription where it matters. */
  subscribed?: boolean;
  /** Free-form extra data for diagnostics (never tokens). */
  details?: Record<string, string | number | boolean | undefined>;
}

export function trackKeyLabel(t: Track): string {
  return `${t.artists.join(', ')} - ${t.title}`;
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '–';
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
