import { describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { formatReport } from '@/core/diagnostics';
import { DEFAULT_SETTINGS } from '@/core/settings';

describe('diagnostics report', () => {
  it('hides names that contain quotes or were cut short', () => {
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
      version: '0.1.0',
    } as ReturnType<typeof browser.runtime.getManifest>);
    const report = formatReport([], DEFAULT_SETTINGS, [
      'reading "Songs for "Anna" 2024" from Spotify',
      'error [Unknown]: could not read "Secret pla…',
      'batch of 4 failed ({"visitor":"abc","token":Secret-tail…), splitting',
    ]);
    expect(report).toContain('reading "…" from Spotify');
    expect(report).not.toMatch(/Anna|2024|Secret/);
  });

  it('describes a job error without the response body', () => {
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
      version: '0.1.0',
    } as ReturnType<typeof browser.runtime.getManifest>);
    const report = formatReport([], DEFAULT_SETTINGS, [], {
      code: 'EndpointChanged',
      message: 'browse: 400',
      service: 'ytmusic',
      details: {
        label: 'browse',
        status: 400,
        body: '{"responseContext":{"visitorData":"CgtPRIVATE"},"title":"My private mix","tru',
        somethingNew: 'user@example.com',
      },
    });
    expect(report).toContain('- code: EndpointChanged');
    expect(report).toContain('- status: 400');
    expect(report).toContain('- response fields: responseContext, visitorData, title');
    expect(report).not.toMatch(/CgtPRIVATE|private mix|example\.com/);
  });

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
