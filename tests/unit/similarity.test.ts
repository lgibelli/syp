import { describe, expect, it } from 'vitest';
import {
  jaroWinkler,
  levenshtein,
  ratio,
  textSimilarity,
  tokenSetRatio,
  tokenSortRatio,
} from '@/core/similarity';

describe('similarity', () => {
  it('levenshtein basics', () => {
    expect(levenshtein('', '')).toBe(0);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(ratio('abc', 'abc')).toBe(1);
    expect(ratio('abc', 'abd')).toBeCloseTo(2 / 3);
  });

  it('jaro-winkler rewards common prefixes', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeGreaterThan(0.95);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
    expect(jaroWinkler('same', 'same')).toBe(1);
  });

  it('token ratios ignore order and extra tokens', () => {
    expect(tokenSortRatio('new york city', 'city new york')).toBe(1);
    expect(tokenSetRatio('bohemian rhapsody', 'bohemian rhapsody remastered 2011')).toBe(1);
    expect(tokenSetRatio('a', 'b')).toBeLessThan(0.5);
  });

  it('textSimilarity blends', () => {
    expect(textSimilarity('hello', 'hello')).toBe(1);
    expect(textSimilarity('hello', 'world')).toBeLessThan(0.5);
    expect(textSimilarity('', 'x')).toBe(0);
  });
});
