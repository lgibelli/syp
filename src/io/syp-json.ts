import { z } from 'zod';
import type { Playlist } from '@/core/model';
import { SERVICE_IDS } from '@/services/hosts';

export const SYP_FORMAT_VERSION = 1;

const TrackSchema = z.looseObject({
  title: z.string().min(1),
  artists: z.array(z.string()).default([]),
  album: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
  isrc: z.string().optional(),
  explicit: z.boolean().optional(),
  ids: z.partialRecord(z.enum(SERVICE_IDS), z.string()).default({}),
  addedAt: z.string().optional(),
});

const PlaylistSchema = z.looseObject({
  name: z.string().min(1),
  description: z.string().optional(),
  kind: z.enum(['playlist', 'liked']).default('playlist'),
  source: z
    .looseObject({ service: z.enum(SERVICE_IDS), id: z.string(), url: z.string().optional() })
    .optional(),
  tracks: z.array(TrackSchema),
});

export const SypFileSchema = z.looseObject({
  format: z.literal('syp'),
  version: z.number().int().positive(),
  exportedAt: z.string().optional(),
  generator: z.string().optional(),
  playlists: z.array(PlaylistSchema),
});

export type SypFile = z.infer<typeof SypFileSchema>;

export function serializeSyp(
  playlists: Playlist[],
  generator: string,
  exportedAt = new Date(),
): string {
  const file: SypFile = {
    format: 'syp',
    version: SYP_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    generator,
    playlists: playlists.map((p) => ({
      name: p.name,
      description: p.description,
      kind: p.kind,
      source: p.source
        ? { service: p.source.service, id: p.source.id, url: p.source.url }
        : undefined,
      tracks: p.tracks.map((t) => ({
        title: t.title,
        artists: t.artists,
        album: t.album,
        durationMs: t.durationMs,
        isrc: t.isrc,
        explicit: t.explicit,
        ids: t.ids,
        addedAt: t.addedAt,
        ...(t.extra ? { extra: t.extra } : {}),
      })),
    })),
  };
  return JSON.stringify(file, null, 2) + '\n';
}

export function isSypJson(value: unknown): boolean {
  return (
    typeof value === 'object' && value !== null && (value as { format?: unknown }).format === 'syp'
  );
}

export function parseSyp(text: string): { playlists: Playlist[]; warnings: string[] } {
  const raw: unknown = JSON.parse(text);
  const r = SypFileSchema.safeParse(raw);
  if (!r.success)
    throw new Error(`Not a valid SYP file: ${r.error.issues[0]?.message ?? 'schema error'}`);
  const warnings: string[] = [];
  if (r.data.version > SYP_FORMAT_VERSION)
    warnings.push(
      `This file was written by a newer SYP (format v${r.data.version}); some data may be ignored.`,
    );
  const playlists: Playlist[] = r.data.playlists.map((p) => ({
    name: p.name,
    description: p.description,
    kind: p.kind,
    source: p.source
      ? { service: p.source.service, id: p.source.id, url: p.source.url }
      : undefined,
    tracks: p.tracks.map((t) => ({
      title: t.title,
      artists: t.artists.length ? t.artists : ['Unknown Artist'],
      album: t.album,
      durationMs: t.durationMs,
      isrc: t.isrc,
      explicit: t.explicit,
      ids: t.ids,
      addedAt: t.addedAt,
      ...(typeof t.extra === 'object' && t.extra
        ? { extra: t.extra as Record<string, unknown> }
        : {}),
    })),
  }));
  return { playlists, warnings };
}
