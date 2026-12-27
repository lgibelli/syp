<p align="center"><img src="docs/images/icon.png" width="128" alt="SYP icon"></p>

<h1 align="center">SYP — Sync Your Playlists</h1>

A browser extension that exports, imports and copies playlists between **Spotify**, **YouTube Music**, **Apple Music** and **Amazon Music**, working directly inside the web players you're already logged into.

<p align="center"><img src="store-assets/screenshot-1-choose-playlists-1280x800.png" width="900" alt="Choosing the playlists to copy"></p>

- No developer API keys and no account to create
- No SYP server: it talks only to the music services you choose, from your own browser
- Portable JSON and CSV export/import, so you keep a backup you own
- Long transfers are saved and resumable; uncertain matches get a review step

> **Status:** working, not on the Chrome Web Store yet. Copies between Spotify and YouTube Music were tested end to end with real accounts in December 2026 (small playlists, both directions, including resuming an interrupted copy). Apple Music and Amazon Music are experimental: no account was available to test them live. What was checked and what is still open is listed per service in `docs/services/`.

## How it works

SYP runs as a Manifest V3 extension. When you start a transfer it opens (or reuses) the service's web player tab and runs a small bundled "page agent" inside it, which performs the same requests the web player makes, with your own session. There is no backend and no telemetry. Details in [`PLAN.md`](PLAN.md).

- **Matching:** ISRC lookup where a service supports it, otherwise metadata search with a scorer that weighs title, artists, duration, album and version markers (live, remix, karaoke…). Matches at or above 85% are accepted, 60–85% are shown for review, the rest are reported as unmatched.
- **Safety:** gentle, human-like pacing per service; writes are verified after every batch and silently dropped tracks are re-queued; hard stops (rate limits, creation gates) pause the job instead of hammering.
- **Formats:** `.syp.json` (lossless, re-importable), CSV (SYP, Exportify and TuneMyMusic columns), spotify-backup `playlists.json`, plain "Artist - Title" lists.

## Install from source

```bash
npm ci
npm run build          # → dist/chrome-mv3
```

Then open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and pick `dist/chrome-mv3`. Click the SYP icon and open the app page. Each service is enabled individually; SYP asks for access the first time you pick one.

Firefox: `npm run build:firefox` (fast follow, not yet tested).

## Development

```bash
npm run dev            # WXT dev mode with reload
npm run check          # typecheck + lint + format + unit tests
npm test               # unit, parser-fixture and golden-set tests
npm run build && npm run test:e2e   # Playwright against the unpacked build
```

Layout: `src/entrypoints` (background, popup, app page, page agents, the Spotify token sniffer), `src/core` (model, matching, jobs, orchestrator), `src/io` (file formats), `src/rpc` (tab and MAIN-world RPC), `src/services/<service>` (`endpoints.ts`, `page-agent.ts`, `parse.ts`, `adapter.ts`, `fixtures/`). Everything volatile about a service lives in its `endpoints.ts`.

## Privacy

See [`docs/PRIVACY.md`](docs/PRIVACY.md). Short version: nothing leaves your browser except the requests you ask SYP to make to your own streaming accounts.

## Credits

- [ytmusicapi](https://github.com/sigma67/ytmusicapi) (MIT) is the reference for YouTube Music request and response shapes.
- [spotify_to_ytmusic](https://github.com/linsomniac/spotify_to_ytmusic) (CC0) for the album-first matching idea and test data.

## Disclaimer

SYP is an independent project and is not affiliated with, endorsed by, or sponsored by Spotify, Google/YouTube, Apple or Amazon. All trademarks belong to their respective owners. The services' terms generally discourage automated access; SYP only acts on your own data, at your request, with gentle pacing. Use it at your own risk. SYP never downloads or plays audio.

## License

[GNU AGPL-3.0](LICENSE). If you distribute SYP or run a modified version as a network service, you must share your source code under the same license.
