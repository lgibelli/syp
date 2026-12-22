import { describe, expect, it } from 'vitest';
import {
  artistSet,
  basicNormalize,
  metadataKey,
  normalizeArtist,
  normalizeIsrc,
  normalizeTitle,
  splitArtists,
  stripDiacritics,
} from '@/core/normalize';

describe('stripDiacritics / basicNormalize', () => {
  it('folds accents and special letters', () => {
    expect(stripDiacritics('Beyoncé Søren Łukasz Straße')).toBe('Beyonce Soren Lukasz Strasse');
    expect(basicNormalize("Don't Stop Me Now")).toBe('dont stop me now');
    expect(basicNormalize('Rock & Roll')).toBe('rock and roll');
    expect(basicNormalize('  Weird   spacing!! ')).toBe('weird spacing');
  });
});

describe('normalizeTitle', () => {
  it('extracts featured artists in brackets', () => {
    const t = normalizeTitle('Empire State of Mind (feat. Alicia Keys)');
    expect(t.clean).toBe('empire state of mind');
    expect(t.featured).toEqual(['Alicia Keys']);
    expect(t.hard).toEqual([]);
  });

  it('extracts trailing feat.', () => {
    const t = normalizeTitle('Levitating feat. DaBaby');
    expect(t.clean).toBe('levitating');
    expect(t.featured).toEqual(['DaBaby']);
  });

  it('separates remaster suffix as a soft marker', () => {
    const t = normalizeTitle('Bohemian Rhapsody - 2011 Remaster');
    expect(t.clean).toBe('bohemian rhapsody');
    expect(t.soft).toContain('remaster');
    expect(t.hard).toEqual([]);
  });

  it('separates live and remix as hard markers', () => {
    expect(normalizeTitle('Creep (Live at Glastonbury)').hard).toEqual(['live']);
    expect(normalizeTitle('Blinding Lights - Major Lazer Remix').hard).toEqual(['remix']);
    expect(normalizeTitle('Blinding Lights - Major Lazer Remix').clean).toBe('blinding lights');
    expect(normalizeTitle('Wonderwall (Acoustic)').hard).toEqual(['acoustic']);
    expect(normalizeTitle('Shape of You (Karaoke Version)').hard).toEqual(['karaoke']);
  });

  it('keeps non-marker parentheticals as part of the name', () => {
    const t = normalizeTitle("(I Can't Get No) Satisfaction");
    expect(t.clean).toBe('i cant get no satisfaction');
    expect(t.extras).toEqual(["I Can't Get No"]);
  });

  it('does not treat "Original Mix" as a remix', () => {
    const t = normalizeTitle('Strobe (Original Mix)');
    expect(t.hard).toEqual([]);
    expect(t.clean).toBe('strobe');
  });

  it('does not mangle names that contain marker words', () => {
    expect(normalizeTitle('Live Forever').clean).toBe('live forever');
    expect(normalizeTitle('Live Forever').hard).toEqual([]);
    expect(normalizeTitle('Edit').clean).toBe('edit');
  });

  it("treats Taylor's Version as soft", () => {
    const t = normalizeTitle("All Too Well (Taylor's Version)");
    expect(t.clean).toBe('all too well');
    expect(t.soft).toContain('version');
    expect(t.hard).toEqual([]);
  });
});

describe('artists', () => {
  it('splits free text artist lists', () => {
    expect(splitArtists('Drake, Rihanna & Future')).toEqual(['Drake', 'Rihanna', 'Future']);
    expect(splitArtists('Jay-Z feat. Alicia Keys')).toEqual(['Jay-Z', 'Alicia Keys']);
    expect(splitArtists('Calvin Harris x Dua Lipa')).toEqual(['Calvin Harris', 'Dua Lipa']);
  });

  it('normalizes and strips a leading "the"', () => {
    expect(normalizeArtist('The Beatles')).toBe('beatles');
    expect(normalizeArtist('Mötley Crüe')).toBe('motley crue');
  });

  it('merges featured artists without duplicates', () => {
    expect(artistSet(['Jay-Z', 'Alicia Keys'], ['alicia keys'])).toEqual(['jay z', 'alicia keys']);
  });
});

describe('isrc and keys', () => {
  it('normalizes ISRCs', () => {
    expect(normalizeIsrc('us-um7-18-00123')).toBe('USUM71800123');
    expect(normalizeIsrc('nope')).toBeUndefined();
    expect(normalizeIsrc(undefined)).toBeUndefined();
  });

  it('builds stable metadata keys', () => {
    expect(metadataKey('Hello (feat. X)', ['Adele'], 295000)).toBe('adele|hello|59');
    expect(metadataKey('Hello', ['ADELE'], undefined)).toBe('adele|hello|x');
  });
});
