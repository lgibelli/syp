/**
 * Text normalization for matching. Everything here is pure and deterministic.
 *
 * Titles are split into a "clean" title plus a set of version markers
 * ("live", "remix", …) so the scorer can penalize a marker that appears on
 * only one side. Featured artists are pulled out of titles and merged into the
 * artist list.
 */

/** Markers that mean a different recording. */
const HARD_MARKERS: Record<string, RegExp> = {
  live: /\b(live|en vivo|ao vivo|unplugged|mtv unplugged|concert)\b/,
  remix: /\b(remix|remixes|rmx|re-?work|bootleg|flip|club mix|dub mix|extended mix|vip mix|vip)\b/,
  acoustic: /\bacoustic\b/,
  instrumental: /\b(instrumental|backing track)\b/,
  karaoke: /\bkaraoke\b/,
  cover:
    /\b(cover|tribute|in the style of|made famous by|originally performed by|as made famous)\b/,
  spedup: /\b(sped[- ]?up|speed[- ]?up|nightcore)\b/,
  slowed: /\b(slowed|slowed and reverb|slowed \+ reverb|reverb)\b/,
  demo: /\bdemo\b/,
  orchestral:
    /\b(orchestral|symphonic|orchestra version|string version|piano version|lo-?fi|8d( audio)?)\b/,
  commentary: /\b(commentary|interview|intro|outro|skit)\b/,
};

/** Markers that usually still mean the same recording. */
const SOFT_MARKERS: Record<string, RegExp> = {
  remaster: /\bre-?master(ed)?\b/,
  edit: /\b(radio edit|single edit|single version|radio version|radio mix|edit)\b/,
  extended: /\b(extended|extended version)\b/,
  mono: /\bmono( version)?\b/,
  stereo: /\bstereo( version)?\b/,
  version: /\b(version|versión|versione|album version|original version|taylor'?s version)\b/,
  deluxe: /\b(deluxe|bonus track|bonus)\b/,
  explicit: /\b(explicit|clean|censored)\b/,
  anniversary: /\b(anniversary|\d{4} mix|\d{2,4} remaster)\b/,
};

const FEAT_SEGMENT = /\b(?:feat\.?|ft\.?|featuring|with|w\/)\s+(.+)$/i;
const FEAT_INLINE =
  /\s*[([{]\s*(?:feat\.?|ft\.?|featuring|with|w\/)\s+([^)\]}]+)[)\]}]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+(.+)$/i;

const SPECIAL_LETTERS: Record<string, string> = {
  ø: 'o',
  Ø: 'O',
  ß: 'ss',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  đ: 'd',
  Đ: 'D',
  ł: 'l',
  Ł: 'L',
  ı: 'i',
  þ: 'th',
  ð: 'd',
};

/** Segments that carry no information about the recording and can be dropped. */
const NEUTRAL_SEGMENT =
  /^(original mix|original|original version|official audio|official|audio|lyrics|lyric video|hq|hd|full|single)$/;

export function stripDiacritics(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[øØßæÆœŒđĐłŁıþð]/g, (c) => SPECIAL_LETTERS[c] ?? c);
}

/** Lowercase, ASCII-fold, unify quotes/ampersands, strip punctuation, collapse spaces. */
export function basicNormalize(s: string): string {
  return stripDiacritics(s)
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(s: string): string[] {
  const n = basicNormalize(s);
  return n ? n.split(' ') : [];
}

export interface NormalizedTitle {
  /** Original title with featured artists and version segments removed, normalized. */
  clean: string;
  /** Hard version markers found (different recording). */
  hard: string[];
  /** Soft version markers found (likely the same recording). */
  soft: string[];
  /** Artists extracted from "feat." segments, raw casing. */
  featured: string[];
  /** Parenthetical content kept as part of the name (no markers found). */
  extras: string[];
}

function detectMarkers(segment: string): { hard: string[]; soft: string[]; drop: boolean } {
  const seg = basicNormalize(segment);
  const hard: string[] = [];
  const soft: string[] = [];
  // "original mix" is the standard dance-music release, not a remix.
  const cleaned = seg.replace(/\boriginal mix\b/g, '').trim();
  const drop = NEUTRAL_SEGMENT.test(seg);
  for (const [name, re] of Object.entries(HARD_MARKERS)) if (re.test(cleaned)) hard.push(name);
  for (const [name, re] of Object.entries(SOFT_MARKERS)) if (re.test(cleaned)) soft.push(name);
  // "edit" alone matches inside words like "edition"; basicNormalize keeps word boundaries so
  // "deluxe edition" would hit "edit" only as a whole word. Drop the false positive anyway.
  if (soft.includes('edit') && /\bedition\b/.test(seg) && !/\bedit\b/.test(seg)) {
    soft.splice(soft.indexOf('edit'), 1);
  }
  return {
    hard,
    soft,
    drop: drop || (hard.length === 0 && soft.length === 0 && cleaned.length === 0),
  };
}

export function normalizeTitle(raw: string): NormalizedTitle {
  let title = raw.trim();
  const featured: string[] = [];

  // Pull out featured artists, in brackets or trailing.
  for (let i = 0; i < 3; i++) {
    const m = FEAT_INLINE.exec(title);
    if (!m) break;
    const names = (m[1] ?? m[2] ?? '').trim();
    if (names) featured.push(...splitArtists(names));
    title = (title.slice(0, m.index) + ' ' + title.slice(m.index + m[0].length)).trim();
  }

  const hard = new Set<string>();
  const soft = new Set<string>();
  const extras: string[] = [];

  // Bracketed segments.
  title = title.replace(/\s*[([{]([^)\]}]*)[)\]}]\s*/g, (_m, inner: string) => {
    const seg = inner.trim();
    if (!seg) return ' ';
    const fm = FEAT_SEGMENT.exec(seg);
    if (fm && /^(feat|ft|featuring|with|w\/)/i.test(seg)) {
      featured.push(...splitArtists(fm[1] ?? ''));
      return ' ';
    }
    const found = detectMarkers(seg);
    if (found.hard.length || found.soft.length || found.drop) {
      found.hard.forEach((h) => hard.add(h));
      found.soft.forEach((s) => soft.add(s));
      return ' ';
    }
    extras.push(seg);
    return ` ${seg} `;
  });

  // Dash suffixes: "Title - 2011 Remaster", "Title - Live at Wembley".
  const dashParts = title.split(/\s+[-–—]\s+/);
  if (dashParts.length > 1) {
    const base = dashParts[0] ?? '';
    const rest = dashParts.slice(1);
    const kept: string[] = [];
    for (const part of rest) {
      const fm = FEAT_SEGMENT.exec(part);
      if (fm && /^(feat|ft|featuring)/i.test(part)) {
        featured.push(...splitArtists(fm[1] ?? ''));
        continue;
      }
      const found = detectMarkers(part);
      if (found.hard.length || found.soft.length || found.drop) {
        found.hard.forEach((h) => hard.add(h));
        found.soft.forEach((s) => soft.add(s));
      } else {
        kept.push(part);
      }
    }
    title = [base, ...kept].join(' ');
  }

  // Markers that live in the base title itself (e.g. "Song (Live)" already handled; "Song Live Version").
  const inBase = detectMarkers(title);
  for (const h of inBase.hard) {
    // Only strip trailing marker words from the base to avoid damaging names like "Live Forever".
    const re = new RegExp(`\\s+(${h === 'live' ? 'live' : h})\\s*$`, 'i');
    if (re.test(title)) {
      hard.add(h);
      title = title.replace(re, '');
    }
  }

  return {
    clean: basicNormalize(title),
    hard: [...hard].sort(),
    soft: [...soft].sort(),
    featured: uniqueNormalized(featured),
    extras,
  };
}

const ARTIST_SPLIT =
  /\s*(?:,|;|\/|&|\+|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\bvs\b\.?|\bversus\b|\band\b|\bx\b|\bwith\b)\s*/i;

/** Split a free-text artist field into individual names. */
export function splitArtists(raw: string): string[] {
  return raw
    .split(ARTIST_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function normalizeArtist(name: string): string {
  return basicNormalize(name).replace(/^the\s+/, '');
}

function uniqueNormalized(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const k = normalizeArtist(n);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(n.trim());
  }
  return out;
}

/** All artists of a track including those found in the title, normalized. */
export function artistSet(artists: readonly string[], featured: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of [...artists, ...featured]) {
    for (const part of a.includes(' feat') || /\bft\.?\b/i.test(a) ? splitArtists(a) : [a]) {
      const n = normalizeArtist(part);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

export function normalizeIsrc(isrc: string | undefined): string | undefined {
  if (!isrc) return undefined;
  const s = isrc.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s) ? s : undefined;
}

/** A stable key for "the same song by metadata", used by the match cache. */
export function metadataKey(
  title: string,
  artists: readonly string[],
  durationMs?: number,
): string {
  const t = normalizeTitle(title);
  const a = artistSet(artists, t.featured)[0] ?? '';
  const bucket = durationMs === undefined ? 'x' : String(Math.round(durationMs / 5000));
  return `${a}|${t.clean}|${bucket}`;
}
