# Spotify (open.spotify.com)

Status: implemented, **reads, search and a small private write verified live on 2026-12-21** (web player 1.3.16). Confidence: medium-high.

## Session

- A runtime-registered MAIN-world content script (`spotify-sniffer`) wraps
  `fetch` and `XMLHttpRequest` at `document_start` and records the headers the
  web player sends: `authorization`, `client-token`, `spotify-app-version`.
  SYP never mints tokens. Registered only after the user grants access to
  `open.spotify.com`; tabs opened earlier are reloaded once.
- The page agent attaches those headers plus `app-platform: WebPlayer` to every
  request. Requests use `credentials: same-origin` (no cookies cross-origin).

## Endpoints (`endpoints.ts`)

- Reads: `POST https://api-partner.spotify.com/pathfinder/v2/query` with
  persisted queries: `profileAttributes`, `libraryV3` (page 50, flattened),
  `fetchPlaylist` (page 200), `fetchLibraryTracks` (page 50), `searchTracks`.
- Writes: `addToPlaylist` (about 100 URIs per call; since 2026-12 it answers
  `data.addItemsToPlaylist` with `AddItemsToPlaylistPayload`), `addToLibrary`
  (used for "like").
- Create: `POST spclient.wg.spotify.com/playlist/v2/playlist` with exactly
  `{"ops":[{"kind":"UPDATE_LIST_ATTRIBUTES","updateListAttributes":{"newAttributes":{"values":{"name":…,"description":…}}}}]}`
  (captured from the web player; extra fields such as `info` or empty arrays get
  a bare 400). Private playlists add `?base-permission=BLOCKED`; the playlist
  then reports `basePermission: "BLOCKED"`. Then file it into the library with
  an `ADD` delta on `POST …/playlist/v2/user/<username>/rootlist/changes`
  (`addFirst`, item attributes `timestamp`/`formatAttributes`/`availableSignals`,
  `info.source.client: WEBPLAYER`). "Public" (on the profile) is the `public`
  attribute of that library entry. The `addItemsToRootlist` GraphQL mutation no
  longer exists (checked 2026-12-21).
- Several operations share one persisted-query hash (for example
  `fetchPlaylist`/`fetchPlaylistContents`, `addToPlaylist`/`removeFromPlaylist`):
  the persisted document holds all of them and `operationName` selects one.
- Persisted-query hashes rotate. On `PersistedQueryNotFound` (HTTP 200 with
  an error body, or 412) the adapter asks the page agent for the loaded
  bundle URLs, fetches them from the extension origin (host permission on
  `open.spotifycdn.com`) and scans for `"<op>","query","<sha256>"`, following
  chunk names found in the bundles. The result is cached for the session.

## Pacing and safety

- Reads about 450 ms apart (900 ms on Gentle). Writes 4.5 s plus up to 2.5 s
  jitter. On 429, backoff from 5 s to 120 s and slow mode for the rest of the job.
- Spotify can answer 200 and drop a write: the orchestrator re-reads the
  playlist after each batch and re-queues the shortfall (verify-after-write).
- Local files are exported by metadata only and never written. Podcast
  episodes and audiobook chapters in playlists are skipped and logged.

## Phase 0 checklist

Verified live on 2026-12-21 (not logged in, anonymous web-player token):

- [x] The sniffer captures `authorization`, `client-token` and `spotify-app-version`
      even when installed after page load (next in-app request).
- [x] Bundle discovery finds every operation in about 0.1 s; six of the October
      seeds had rotated, `addItemsToRootlist` no longer exists. Seeds refreshed.
- [x] `fetchPlaylist` on a public 50-track playlist: all ids, albums and durations.
- [x] `searchTracks` variables and response path. Matching: 20/20 auto from a
      Spotify chart to YouTube Music, 28/30 auto from YouTube Music favourites to
      Spotify (1 review for a Japanese artist name, 1 remix fixed by the
      full-title query).

Verified live on 2026-12-21 with a logged-in account:

- [x] `profileAttributes`; `libraryV3` as written (9 entries in one request; no
      track counts in this response).
- [x] `fetchLibraryTracks` for Liked Songs. The track URI is now only on the
      wrapper (`track._uri`), not in `track.data`: fixed, ids were missing.
- [x] `fetchPlaylist` up to 363 tracks (pages of 200). A podcast episode inside a
      playlist arrives as `EpisodeOrChapterResponseWrapper`: now skipped, and paging
      advances by the raw item count.
- [x] Private create + library filing + `addToPlaylist` with 15 tracks: all
      present, in order, playlist first in the library and `basePermission: BLOCKED`.

Still open:

- [ ] Maximum `addToPlaylist` batch; silent-drop threshold with the default pacing.
- [ ] Folders in `libraryV3`; very large playlists (thousands of tracks).
- [ ] `addToLibrary` (like) response shape.
- [ ] Does `spclient.wg.spotify.com/metadata/4/track/{gid}` return ISRC as JSON from the page? (songmirror says no.)
