import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installAppleAgent } from '@/services/apple/page-agent';

export default defineUnlistedScript(() => {
  installAppleAgent();
});
