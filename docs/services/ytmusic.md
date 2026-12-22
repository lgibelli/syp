# YouTube Music (music.youtube.com)

Status: implemented, **reads, search and small writes verified live on 2026-12-21** (client 1.20261213). Confidence: high
(shapes follow ytmusicapi 1.12).

## Session

- Everything comes from the page: `ytcfg` provides `INNERTUBE_CONTEXT`,
  `INNERTUBE_CLIENT_VERSION`, `VISITOR_DATA`, `SESSION_INDEX`,
  `DELEGATED_SESSION_ID` (brand accounts) and `USER_SESSION_ID`.
- `Authorization` is computed per request from the `SAPISID`,
  `__Secure-1PAPISID` and `__Secure-3PAPISID` cookies in the 3-hash form
  (`SAPISIDHASH ts_hash_u SAPISID1PHASH … SAPISID3PHASH …`, hash input
  `"<usid> <ts> <sid> https://music.youtube.com"`). On a 401 the adapter falls
  back once to the legacy single `SAPISIDHASH`.
- Requests: `POST https://music.youtube.com/youtubei/v1/<endpoint>?prettyPrint=false`
  with `credentials: include` and the page's own `context`.

## Endpoints (`endpoints.ts`)

- Library: `browse FEmusic_liked_playlists` (grid, skip the "New playlist"
  tile, `ctoken`/`continuation` paging). Liked Music: `browse VLLM`.
- Playlist: `browse VL<id>`, then `browse { continuation }` with
  `continuationItemRenderer` tokens (also inside `commandExecutorCommand`).
- Search: `search { query, params }` with the songs filter
  `EgWKAQIIAWoMEA4QChADEAQQCRAF`; videos filter as a fallback when songs are
  empty; albums filter for the album-first strategy, then `browse MPRE…`.
- Create: `playlist/create { title, description, privacyStatus, videoIds? }`.
  `<` and `>` are stripped from titles; HTML from descriptions.
- Add: `browse/edit_playlist` with `ACTION_ADD_VIDEO` + `DEDUPE_OPTION_SKIP`,
  batches of 100. Like: `like/like { target: { videoId } }`.

## Quirks handled

- No access is not an HTTP error: a session YouTube Music does not accept, or a
  playlist it may not see, gets a 200 with no `contents`. The adapter reads the
  `logged_in` flag in `responseContext.serviceTrackingParams`: when it is `0` it
  reloads the tab and retries once (`SessionExpired` if that fails); otherwise the
  playlist is reported as not available (`NotFound`).
- Stale reads: a new playlist can be served empty for a while after a write. The
  orchestrator reads again before adding anything twice.
- 5,000-item cap: the orchestrator continues in "Name (part 2)".
- Settle window after create: 409 / 400 "Precondition" retried up to 8 times, 5 s apart.
- One bad videoId fails a batch: failed batches are bisected to isolate it.
- Creation gate (`showEngagementPanelEndpoint` without `playlistId`, or
  "too many playlists"): hard stop, job pauses for a few hours.
- "automated queries" 429: hard stop for an hour.
- Per-session create cap (default 20) and 45 s between creates.

## Phase 0 checklist

Verified live on 2026-12-21 with a personal (non-brand) account:

- [x] 3-hash authorization accepted for browse, search, create and edit.
- [x] Library grid (`FEmusic_liked_playlists` + continuations): 33 entries; owned
      detection right (owned playlists carry `playlistEditorEndpoint`, `RDCLAK`/`RDPN`
      auto playlists do not).
- [x] Playlist read with continuations (394/394 tracks, 4 pages). Artist runs use
      localized separators (`' & '`, `' e '`, `', '`), now skipped by position.
- [x] Liked Music: the header says 939, the service lists 856 rows of which 820
      unique (the web UI shows the same). The orchestrator drops repeats and logs
      the gap.
- [x] Search with the songs filter and album-first fallback; round trip of 30 own
      tracks: 22 exact, 7 same song as the "song" version of a video, 1 remix
      missed (fixed: queries now keep the version text first).
- [x] Private playlist create + `edit_playlist` with 15 videos and one invalid id:
      the whole batch fails with 400 "Sorry, something went wrong", the bisection
      isolates the bad id (about 22 s for 16 ids). The header track count lags
      right after a write ("7" with 15 listed); the snapshot uses the listed count.

End to end with the unpacked extension on 2026-12-22 (private playlists, checked on
the services' own pages):

- [x] YouTube Music → Spotify, 15/15; back to YouTube Music, 15/15 in order (13 same
      video, 2 another version of the same song).
- [x] Tab closed while matching, then resumed: no duplicates, review step included.
- [x] Tab closed at the start of the write phase, then resumed: no duplicates.

Covered end to end against a mock service (`tests/e2e/ytmusic.spec.ts`), not live:

- [x] Signed-out answers (recovered by a reload, or paused), a playlist that is no
      longer available, and a tab closed after sending tracks but before confirming.

Still open:

- [ ] `edit_playlist` with 100 actions; behaviour above 100.
- [ ] Creation gate behaviour on a fresh account; `videoIds` inline on create.
- [ ] Brand accounts.
- [ ] `like/like` response shape and rate.
