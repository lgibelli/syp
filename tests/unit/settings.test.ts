import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, parseSettings, saveSettings } from '@/core/settings';

describe('settings', () => {
  it('has nested defaults', () => {
    expect(DEFAULT_SETTINGS.thresholds.auto).toBe(0.85);
    expect(DEFAULT_SETTINGS.ytmusic.likedMode).toBe('playlist');
    expect(DEFAULT_SETTINGS.apple.hourlyBudget).toBe(220);
  });

  it('tolerates corrupt stored values', () => {
    const s = parseSettings({ ratePreset: 'turbo', nameTemplate: 'X {name}' });
    expect(s.ratePreset).toBe('gentle');
    expect(s.nameTemplate).toBe('X {name}');
  });

  it('round-trips through storage with a deep merge', async () => {
    const a = await loadSettings();
    expect(a).toEqual(DEFAULT_SETTINGS);
    const b = await saveSettings({ ytmusic: { ...a.ytmusic, allowUploads: true } });
    expect(b.ytmusic.allowUploads).toBe(true);
    expect(b.ytmusic.likedMode).toBe('playlist');
    const c = await loadSettings();
    expect(c.ytmusic.allowUploads).toBe(true);
  });
});
