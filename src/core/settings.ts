import { browser } from 'wxt/browser';
import { z } from 'zod';
import { SERVICE_IDS } from '@/services/hosts';

export const RATE_PRESETS = ['gentle', 'normal'] as const;
export type RatePreset = (typeof RATE_PRESETS)[number];

export const SettingsSchema = z.object({
  /** "gentle" multiplies every pacing gap; "normal" uses the adapter defaults. */
  ratePreset: z.enum(RATE_PRESETS).default('gentle'),
  thresholds: z
    .object({
      auto: z.number().min(0).max(1).default(0.85),
      review: z.number().min(0).max(1).default(0.6),
    })
    .prefault({}),
  /** Name of created playlists: {name} = source name, {service} = source service. */
  nameTemplate: z.string().min(1).default('{name}'),
  createPrivate: z.boolean().default(true),
  /** Re-read the destination after each write batch and re-queue the shortfall. */
  verifyWrites: z.boolean().default(true),
  ytmusic: z
    .object({
      allowUploads: z.boolean().default(false),
      allowVideos: z.boolean().default(true),
      /** How Liked Songs are copied to YouTube Music. */
      likedMode: z.enum(['playlist', 'like']).default('playlist'),
      createCapPerSession: z.number().int().min(1).max(500).default(20),
    })
    .prefault({}),
  apple: z
    .object({
      /** Requests per rolling hour SYP allows itself (Apple's limit is about 250-280). */
      hourlyBudget: z.number().int().min(20).max(1000).default(220),
    })
    .prefault({}),
  amazon: z
    .object({
      /** Send GraphQL from the extension origin instead of the page (Phase 0 fallback). */
      transport: z.enum(['page', 'extension']).default('page'),
    })
    .prefault({}),
  /** Services for which the one-time account-safety notice was acknowledged. */
  accountNoticeAcked: z.partialRecord(z.enum(SERVICE_IDS), z.boolean()).default({}),
  /** Shown once after install. */
  welcomeSeen: z.boolean().default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;

const KEY = 'settings';

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

export function parseSettings(raw: unknown): Settings {
  const r = SettingsSchema.safeParse(raw ?? {});
  if (r.success) return r.data;
  // A corrupt stored object should not brick the app: fall back to defaults
  // while keeping any valid top-level keys.
  const out: Record<string, unknown> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const probe = SettingsSchema.safeParse({ [k]: v });
      if (probe.success) out[k] = v;
    }
  }
  return SettingsSchema.parse(out);
}

export async function loadSettings(): Promise<Settings> {
  const got = await browser.storage.local.get(KEY);
  return parseSettings(got[KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = SettingsSchema.parse(deepMerge(current, patch));
  await browser.storage.local.set({ [KEY]: next });
  return next;
}

export function onSettingsChange(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== 'local' || !(KEY in changes)) return;
    cb(parseSettings(changes[KEY]?.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Partial<T>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      cur &&
      typeof cur === 'object' &&
      !Array.isArray(cur)
    ) {
      out[k] = deepMerge(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}
