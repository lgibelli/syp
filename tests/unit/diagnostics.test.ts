import { describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { formatReport } from '@/core/diagnostics';
import { DEFAULT_SETTINGS } from '@/core/settings';

describe('diagnostics report', () => {
  it('keeps playlist names out of a report meant for a public issue', () => {
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
      version: '0.1.0',
    } as ReturnType<typeof browser.runtime.getManifest>);
    const report = formatReport([], DEFAULT_SETTINGS, [
      '19:14:23 reading "My private mix" from YouTube Music',
      '19:14:23 error [EndpointChanged]: browse playlist: unexpected shape',
    ]);
    expect(report).not.toContain('My private mix');
    expect(report).toContain('reading "…" from YouTube Music');
    expect(report).toContain('error [EndpointChanged]: browse playlist: unexpected shape');
  });
});
