import type { Playlist } from '@/core/model';
import { importCsv } from './csv';
import { isSpotifyBackup, parseSpotifyBackup } from './spotify-backup';
import { isSypJson, parseSyp } from './syp-json';
import { parseTextList } from './text-list';

export type ImportFormat = 'syp' | 'spotify-backup' | 'csv' | 'text';

export interface ImportResult {
  format: ImportFormat;
  playlists: Playlist[];
  warnings: string[];
}

export function baseName(fileName: string): string {
  return fileName.replace(/\.(syp\.json|json|csv|txt)$/i, '') || 'Imported playlist';
}

export function importText(text: string, fileName: string): ImportResult {
  const name = baseName(fileName);
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      throw new Error('The file looks like JSON but could not be parsed');
    }
    if (isSypJson(value)) {
      const r = parseSyp(trimmed);
      return { format: 'syp', ...r };
    }
    if (isSpotifyBackup(value))
      return { format: 'spotify-backup', playlists: parseSpotifyBackup(value), warnings: [] };
    throw new Error(
      'Unrecognized JSON. SYP reads .syp.json files and spotify-backup playlists.json files.',
    );
  }
  if (/\.csv$/i.test(fileName) || /^[^\n]*,[^\n]*\n/.test(text)) {
    const r = importCsv(text, name);
    return { format: 'csv', ...r };
  }
  const playlist = parseTextList(text, name);
  if (playlist.tracks.length === 0) throw new Error('No tracks found in the file');
  return { format: 'text', playlists: [playlist], warnings: [] };
}
