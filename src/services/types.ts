import type { AlbumCandidate, MatchDestination, TrackQuery } from '@/core/matching';
import type {
  Candidate,
  PlaylistKind,
  PlaylistRef,
  PlaylistSummary,
  ServiceId,
  Session,
  Track,
} from '@/core/model';
import type { AgentRequest, AgentResponse } from '@/rpc/agent-protocol';

export interface Capabilities {
  readPlaylists: boolean;
  readLiked: boolean;
  writePlaylists: boolean;
  writeLiked: boolean;
  /** Exact lookup by ISRC on this service. */
  isrcLookup: boolean;
  /** Tracks per add request. */
  maxAddBatch: number;
  /** ISRCs per lookup request, when isrcLookup is true. */
  isrcBatch?: number;
  /** Hard cap on items per playlist, when known. */
  maxPlaylistSize?: number;
  /** Whether the ISRC is available when reading tracks. */
  isrcOnRead: 'yes' | 'no' | 'partial';
  /** Write paths not confirmed live yet (shown as experimental in the UI). */
  experimental?: boolean;
}

export interface ServiceLimits {
  readGapMs: number;
  writeGapMs: number;
  createGapMs: number;
  jitterMs: number;
  /** Requests per rolling hour, when the service enforces one. */
  hourlyBudget?: number;
  /** Maximum playlist creations per app session, when the service gates them. */
  createCapPerSession?: number;
}

export interface NewPlaylist {
  name: string;
  description?: string;
  privacy: 'PRIVATE' | 'PUBLIC' | 'UNLISTED';
  /** Some services accept the first batch of tracks inline. */
  trackIds?: string[];
}

export interface CreatedPlaylist {
  id: string;
  name: string;
  url?: string;
}

export interface AddResult {
  /** IDs the service accepted (not yet verified). */
  accepted: string[];
  /** IDs the service rejected explicitly. */
  rejected: string[];
}

export interface ReadPage {
  tracks: Track[];
  /** Opaque cursor for the next page, null when done. */
  next: string | null;
  /** Total count when the service reports it. */
  total?: number;
}

export interface DestinationSnapshot {
  /** Native track IDs currently in the playlist, in order. */
  ids: string[];
  total: number;
}

export interface ServiceAdapter extends MatchDestination {
  readonly id: ServiceId;
  readonly name: string;
  readonly capabilities: Capabilities;
  readonly limits: ServiceLimits;

  getSession(): Promise<Session>;
  listPlaylists(): AsyncIterable<PlaylistSummary>;
  /** Read one page of a playlist or of Liked Songs, resumable by cursor. */
  readTracks(ref: PlaylistRef, cursor: string | null): Promise<ReadPage>;

  search(q: TrackQuery): Promise<Candidate[]>;
  findByIsrc?(isrcs: string[]): Promise<Map<string, Candidate[]>>;
  findAlbum?(artist: string, album: string): Promise<AlbumCandidate[]>;
  getAlbumTracks?(albumId: string): Promise<Candidate[]>;

  createPlaylist(p: NewPlaylist): Promise<CreatedPlaylist>;
  addTracks(ref: PlaylistRef, ids: string[]): Promise<AddResult>;
  /** Read what the destination holds, used for dedupe and verify-after-write. */
  snapshot(ref: PlaylistRef): Promise<DestinationSnapshot>;
  like?(ids: string[]): Promise<AddResult>;

  trackUrl(id: string): string | undefined;
  playlistUrl(id: string, kind?: PlaylistKind): string | undefined;
}

/** Where a service request is executed. */
export interface Transport {
  request(req: AgentRequest): Promise<AgentResponse>;
}

export interface ServiceLog {
  (line: string): void;
}
