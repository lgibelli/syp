# Amazon Music (music.amazon.com and regional domains)

Status: implemented as **experimental**, **not verified live**. Confidence: low.

## Session

- The page agent reads `window.amznMusic.appConfig` (awaiting
  `dynamicConfig.loaderPromise` when present): `accessToken`, `deviceId`,
  `deviceType`, `customerId`, `marketplaceId`, `musicTerritory`, `siteRegion`.
- GraphQL requests go to `https://gql.music.amazon.dev` with
  `authorization: AmznMusic base64({deviceId, deviceType, access_token})` and the
  web client's public `x-api-key`. If the page's CORS policy refuses the call,
  the adapter switches to the extension-origin transport (host permission on
  `gql.music.amazon.dev`), fetching the same headers from the page agent.
- Always use the account's home marketplace domain.

## Operations (`endpoints.ts`)

- `user.playlists(roleFilter: OWNER)` (cursor, 100), `playlist(id).tracks`,
  `user.tracks` (liked), `searchTracks` with field `name` (text) or `isrc`,
  `createPlaylist(title, description, visibility, trackAsins)`,
  `appendTracks(playlistId, trackIds, rejectDuplicateTracks)`,
  `setTrackLikeState(trackId, "LIKE")`.
- Tracks are ASINs that differ between territories; SYP stores the ASIN and
  the territory in exports.

## Phase 0 checklist

- [ ] Does the GraphQL host accept calls from the page (CORS)? From the extension origin?
- [ ] `appendTracks` batch size (songmirror adds one at a time); `rejectDuplicateTracks` semantics.
- [ ] Prime vs Unlimited: can Prime-only accounts add arbitrary tracks?
- [ ] Pagination and rate limits; `visibility` values; `likeState` values.
- [ ] Fallback routes if GraphQL fails: mesk skill endpoints, Redux store dispatch, DOM export.
