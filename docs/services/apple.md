# Apple Music (music.apple.com)

Status: implemented, **not yet verified live** (Phase 0). Confidence:
medium-high on mechanics, low on throughput. Ships as **experimental** in v1
(no Apple Music account was available for live testing).

## Session

- The page agent reads the configured MusicKit instance: `developerToken`,
  `musicUserToken`, `isAuthorized`, `storefrontId`. Fallback: the
  `media-user-token` cookie plus the public `AMPWebPlay` JWT found in the
  loaded `/assets/index~*.js` bundle (regex in `endpoints.ts`).
- Requests go to `amp-api.music.apple.com/v1` (library, catalog, writes) and
  `amp-api-edge.music.apple.com/v1` (search) with `Authorization: Bearer <dev>`
  and `media-user-token`. The page origin satisfies the origin-bound token.
- `GET /me/account?meta=subscription` decides whether an active subscription
  exists; a 403 is surfaced as "subscription required".

## Endpoints (`endpoints.ts`)

- Library playlists: `GET /me/library/playlists?limit=100`, follow `next`.
  Only `canEdit: true` playlists are writable; SYP always creates new ones.
- Tracks: `GET /me/library/playlists/{id}/tracks?limit=100&include=catalog`.
  Library songs carry no ISRC; the catalog relationship provides it and the
  portable catalog ID. "Library Songs" (`/me/library/songs`) stands in for
  favourites until the Favorite Songs endpoint is confirmed.
- ISRC lookup: `GET /catalog/{sf}/songs?filter[isrc]=A,B,…` (25 per request).
- Search: `GET /catalog/{sf}/search?types=songs&term=…&limit=25`.
- Create: `POST /me/library/playlists` (first batch may be inline). Add:
  `POST /me/library/playlists/{id}/tracks`, batches of 100, bisected on 500.
  "Like": `POST /me/library?ids[songs]=…` (adds to the library).

## Rate limit

- About 250–280 requests per rolling hour were observed from outside the
  browser. SYP keeps a persisted sliding-window budget (default 220/hour,
  adjustable in Settings) and shows an honest ETA. A 429 is treated as
  "retry later", never as "not found".

## Phase 0 checklist

- [ ] In-page rate limit (requests per hour before a 429) and whether it is per token.
- [ ] Whether `include=catalog` returns the catalog song for every library song.
- [ ] The Favorite Songs list endpoint.
- [ ] Verify-after-write reliability; the `canEdit` rule; 500 on specific recordings.
- [ ] Search host: `amp-api-edge` vs `amp-api`.
- [ ] `next` link format (relative `/v1/...`).
