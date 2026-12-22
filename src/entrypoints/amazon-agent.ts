import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installAmazonAgent } from '@/services/amazon/page-agent';

export default defineUnlistedScript(() => {
  installAmazonAgent();
});
