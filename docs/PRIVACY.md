# SYP — Privacy Policy

_Last updated: 2026-12-22_

SYP (Sync Your Playlists) is a browser extension that exports, imports and copies playlists between music streaming services. It has **no server, no account system and no telemetry**. The developer never receives any data from the extension.

## What SYP does with your data

- SYP runs inside the web players you are already logged into (Spotify, YouTube Music, Apple Music, Amazon Music) and talks to those services **only when you start a job**, using your own browser session. It never asks for your passwords and never creates API keys or tokens of its own. To act in your session it uses the sign-in data the web player already holds (cookies and request headers). That data is used only inside that service's tab, is sent only to that same service and is not stored by SYP.
- Playlist contents read from a service are kept in your browser's local extension storage (IndexedDB) so that long jobs can resume. You can delete any job from the Jobs page.
- A local "match cache" remembers which track on one service was matched to which track on another, so re-syncs are faster. You can clear it in Settings.
- Settings are stored in the browser's extension storage.
- "Copy report" and "Copy diagnostics" put a technical report on your clipboard, and nothing is sent unless you paste it somewhere. It leaves out your account name, playlist names and the services' responses.
- Files you export are saved by your browser to your computer. Files you import are read locally.

## What leaves your browser

Only requests to the music services you enabled, made to their own endpoints, with your own session, to list and read your playlists, to search for the matching songs and to write the playlists you asked for. A copy therefore tells the destination service which songs you are looking for. Nothing is sent anywhere else, and nothing is sent to the developer.

## Permissions

- **Optional host access per service** (for example `open.spotify.com`): requested the first time you enable that service in SYP, revocable in Settings. SYP needs it to run inside that service's web player.
- **storage / unlimitedStorage**: local settings, jobs and the match cache.
- **scripting**: to run SYP's small page agent inside the service tab you are logged into.

## Limited Use disclosure

SYP's use of information received from browser APIs and from the services' web players is limited to the single purpose of transferring and backing up your playlists at your request. No data is sold, shared, or used for advertising or analytics.

## Contact

Open an issue at <https://github.com/lgibelli/syp/issues>.
