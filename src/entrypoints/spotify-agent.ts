import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installSpotifyAgent } from '@/services/spotify/page-agent';

export default defineUnlistedScript(() => {
  installSpotifyAgent();
});
