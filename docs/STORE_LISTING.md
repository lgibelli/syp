# SYP — Chrome Web Store listing (draft)

Copy-paste source for the store submission. Keep in sync with the manifest.

## Item name

```
SYP - Sync Your Playlists
```

## Summary (≤132 chars)

```
Export, import and copy playlists between Spotify, YouTube Music, Apple Music and Amazon Music. No account, nothing leaves your browser.
```

## Detailed description

```
SYP copies your playlists between streaming services and backs them up to files you own. It works inside the web players you are already logged into, so there is no account to create, no API key, no server and no limits set by a third party.

WHAT IT DOES
• Copy playlists and Liked Songs from one service to another, with careful track matching and a review step for uncertain matches.
• Export any playlist to a portable SYP JSON file or CSV, and import those files (plus spotify-backup JSON and plain "Artist - Title" lists) into any supported service.
• Long transfers are saved and resumable: close the tab and continue later.
• Gentle, human-like pacing on every service. Writes are verified after each batch.

PRIVACY
• No server, no account, no telemetry. Your playlists and sessions never leave your browser.
• Access to each service is optional and requested only when you enable it.

LIMITATIONS
• Apple Music and Amazon Music support is experimental: it has not been tested with real accounts yet and may not work. Please report problems on GitHub.
• Apple Music limits requests per hour, so large transfers there take longer.
• SYP never downloads or plays audio.

SYP is free software (AGPL-3.0). It is an independent project and is not affiliated with, endorsed by, or sponsored by Spotify, Google/YouTube, Apple or Amazon.
```

## Single purpose

```
Transfer and back up the user's music playlists between streaming services.
```

- **Category:** Productivity (or Entertainment)
- **Privacy policy URL:** GitHub Pages copy of `docs/PRIVACY.md`

## Permission justifications

| Permission                                                                                                                                              | Justification                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Optional host permissions (`open.spotify.com`, `music.youtube.com`, `music.apple.com`, `music.amazon.*`, `gql.music.amazon.dev`, `open.spotifycdn.com`) | Each service is enabled individually by the user. SYP needs to run inside that service's web player tab to read and write the user's own playlists with the user's own session. The CDN host is read only to discover changed request signatures (data, not code). |
| `scripting`                                                                                                                                             | Runs SYP's bundled page agent inside the service tab the user enabled and calls it to read or write playlists.                                                                                                                                                     |
| `storage`, `unlimitedStorage`                                                                                                                           | Settings, resumable jobs (playlists being transferred) and the local match cache. Large libraries can exceed the default quota.                                                                                                                                    |

## Branding

SYP uses its own name and icon. Service names appear as plain text only; no service logos are used.
