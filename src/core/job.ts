import type {
  MatchResult,
  Playlist,
  PlaylistKind,
  PlaylistSummary,
  ServiceId,
  Track,
} from './model';

export type JobStatus =
  | 'created'
  | 'reading'
  | 'matching'
  | 'review' // waiting for the user to resolve uncertain matches
  | 'writing'
  | 'paused'
  | 'done'
  | 'failed'
  | 'cancelled';

export const ACTIVE_STATUSES: readonly JobStatus[] = ['reading', 'matching', 'writing'];
export const RESUMABLE_STATUSES: readonly JobStatus[] = [
  'created',
  'reading',
  'matching',
  'review',
  'writing',
  'paused',
];

export type JobSource =
  | { kind: 'service'; service: ServiceId; playlists: PlaylistSummary[] }
  | { kind: 'file'; fileName: string; format: string; playlists: Playlist[] };

export type ExportFormat = 'syp' | 'csv';

export type JobDestination =
  | {
      kind: 'service';
      service: ServiceId;
      /** Create new playlists (default) or append to existing ones. */
      mode: 'create' | 'append';
      nameTemplate: string;
      privacy: 'PRIVATE' | 'PUBLIC' | 'UNLISTED';
      /** For append mode: source playlist id → destination playlist id. */
      appendTargets?: Record<string, { id: string; name: string }>;
      /** YouTube Music only: copy Liked Songs into a playlist or like them. */
      likedMode: 'playlist' | 'like';
    }
  | { kind: 'file'; format: ExportFormat };

export interface JobOptions {
  /** Accept "review" matches automatically with the best candidate (not recommended). */
  autoAcceptReview: boolean;
  allowUploads: boolean;
  allowVideos: boolean;
  verifyWrites: boolean;
  thresholds: { auto: number; review: number };
}

export interface JobProgress {
  playlists: number;
  playlistsDone: number;
  tracksRead: number;
  tracksTotal?: number;
  matched: number;
  review: number;
  unmatched: number;
  written: number;
  toWrite: number;
  /** Rough ETA for the remaining work, seconds. */
  etaSeconds?: number;
  phaseLabel?: string;
}

export interface PauseInfo {
  code: string;
  message: string;
  /** When the job may resume automatically, ISO. Undefined = manual resume only. */
  resumeAt?: string;
  at: string;
}

export interface SerializedError {
  code: string;
  message: string;
  service?: ServiceId;
  details?: Record<string, unknown>;
}

export interface JobStats {
  requests: number;
  retries: number;
  startedAt?: string;
  finishedAt?: string;
  /** Diagnostics lines (short, sanitized). */
  log: string[];
}

export interface JobRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  status: JobStatus;
  source: JobSource;
  destination: JobDestination;
  options: JobOptions;
  progress: JobProgress;
  pause?: PauseInfo;
  error?: SerializedError;
  stats: JobStats;
}

export interface DestinationPlaylist {
  id: string;
  name: string;
  url?: string;
  /** When a playlist had to be split (YouTube Music 5,000 cap), the extra parts. */
  parts: { id: string; name: string; url?: string }[];
}

export interface WriteReport {
  /** Destination track IDs confirmed present after verification. */
  written: number;
  /** Destination track IDs we gave up on (bisected out or exhausted retries). */
  failed: string[];
  /** Tracks skipped because they were already in the destination. */
  skippedExisting: number;
}

export interface JobPlaylistRecord {
  jobId: string;
  index: number;
  sourceId: string;
  name: string;
  description?: string;
  kind: PlaylistKind;
  expectedCount?: number;
  sourceUrl?: string;
  tracks: Track[];
  readDone: boolean;
  /** Adapter-specific opaque cursor to resume reading. */
  readCursor?: string | null;
  /** Index-aligned with tracks; missing entries have not been matched yet. */
  matches: Record<number, MatchResult>;
  matchCursor: number;
  dest?: DestinationPlaylist;
  /** Ordered destination IDs still to write (deduped). */
  writeQueue?: string[];
  /** Per destination ID, how many times a write was attempted. */
  writeAttempts: Record<string, number>;
  /** Destination IDs confirmed present. */
  writtenIds: string[];
  report: WriteReport;
}

export function emptyProgress(): JobProgress {
  return {
    playlists: 0,
    playlistsDone: 0,
    tracksRead: 0,
    matched: 0,
    review: 0,
    unmatched: 0,
    written: 0,
    toWrite: 0,
  };
}

export function isActive(status: JobStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

export function describeStatus(status: JobStatus): string {
  switch (status) {
    case 'created':
      return 'Ready';
    case 'reading':
      return 'Reading source';
    case 'matching':
      return 'Matching tracks';
    case 'review':
      return 'Needs review';
    case 'writing':
      return 'Writing';
    case 'paused':
      return 'Paused';
    case 'done':
      return 'Done';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}
