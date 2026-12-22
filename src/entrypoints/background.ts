import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { syncRuntimeScripts } from '@/rpc/permissions';

/**
 * The service worker does very little on purpose: MV3 workers are killed
 * when idle, so all long-running work lives in the app page.
 */
export default defineBackground(() => {
  browser.runtime.onInstalled.addListener((details) => {
    void syncRuntimeScripts();
    if (details.reason === 'install')
      void browser.tabs.create({ url: browser.runtime.getURL('/app.html') + '#/' });
  });
  browser.runtime.onStartup.addListener(() => {
    void syncRuntimeScripts();
  });
  browser.permissions.onAdded.addListener(() => void syncRuntimeScripts());
  browser.permissions.onRemoved.addListener(() => void syncRuntimeScripts());
});
