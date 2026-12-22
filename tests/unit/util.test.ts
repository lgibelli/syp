import { afterEach, expect, it, vi } from 'vitest';
import { clockTime } from '@/core/util';

afterEach(() => void vi.unstubAllEnvs());

it('shows log times in the local time zone', () => {
  const at = new Date('2026-12-22T16:05:09Z');
  vi.stubEnv('TZ', 'Asia/Tokyo');
  expect(clockTime(at)).toBe('01:05:09');
  vi.stubEnv('TZ', 'UTC');
  expect(clockTime(at)).toBe('16:05:09');
});
