import type { Track } from '@/core/model';
import { toCsv } from './csv';

export interface UnmatchedItem {
  playlist: string;
  track: Track;
  reason: string;
}

export function unmatchedCsv(items: readonly UnmatchedItem[]): string {
  const rows: string[][] = [
    ['Playlist', 'Track name', 'Artist name(s)', 'Album', 'ISRC', 'Duration (ms)', 'Reason'],
  ];
  for (const it of items) {
    rows.push([
      it.playlist,
      it.track.title,
      it.track.artists.join(', '),
      it.track.album ?? '',
      it.track.isrc ?? '',
      it.track.durationMs !== undefined ? String(it.track.durationMs) : '',
      it.reason,
    ]);
  }
  return toCsv(rows);
}
