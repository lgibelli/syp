import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installYtmusicAgent } from '@/services/ytmusic/page-agent';

export default defineUnlistedScript(() => {
  installYtmusicAgent();
});
