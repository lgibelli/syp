# SYP — Chrome Web Store listing (draft)

Copy-paste source for the store submission. Keep in sync with the manifest.

## Item name

```
SYP - Sync Your Playlists
```

## Summary (≤132 chars)

```
Copy playlists between Spotify, YouTube Music, Apple Music and Amazon Music, or save them to a file. No account, no server.
```

## Detailed description

```
SYP copies your playlists between streaming services and backs them up to files you own. It works inside the web players you are already logged into, so there is no account to create, no API key and no server in between.

WHAT IT DOES
• Copy playlists and Liked Songs from one service to another, with careful track matching and a review step for uncertain matches.
• Export any playlist to a portable SYP JSON file or CSV, and import those files (plus spotify-backup JSON and plain "Artist - Title" lists) into any supported service.
• New playlists are private unless you choose otherwise.
• Long copies are saved: if you close the tab, resume later without duplicates.
• Songs are added at a gentle pace, and SYP checks that they really arrived.

PRIVACY
• No server, no account, no tracking. SYP talks only to the music services you choose, from your own browser; nothing is sent to the developer.
• Access to each service is optional and requested only when you enable it.

LIMITATIONS
• Apple Music and Amazon Music support is experimental: it has not been tested with real accounts yet and may not work. Please report problems on GitHub.
• Songs that a service does not have cannot be copied. SYP lists them, and you can save the list as a CSV file.
• Apple Music limits requests per hour, so large copies there take longer.
• SYP never downloads or plays audio.

SYP is free software (AGPL-3.0). It is an independent project and is not affiliated with, endorsed by, or sponsored by Spotify, Google/YouTube, Apple or Amazon.
```

## Single purpose

```
Transfer and back up the user's music playlists between streaming services.
```

- **Category:** Productivity (or Entertainment)
- **Language:** English
- **Visibility:** Public
- **Homepage URL:** `https://github.com/lgibelli/syp`
- **Support URL:** `https://github.com/lgibelli/syp/issues`
- **Privacy policy URL:** `https://github.com/lgibelli/syp/blob/main/docs/PRIVACY.md` (works once this branch is on `main`)

## Permission justifications

| Permission                                                                                                                                              | Justification                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Optional host permissions (`open.spotify.com`, `music.youtube.com`, `music.apple.com`, `music.amazon.*`, `gql.music.amazon.dev`, `open.spotifycdn.com`) | Each service is enabled individually by the user. SYP needs to run inside that service's web player tab to read and write the user's own playlists with the user's own session. The CDN host is read only to discover changed request signatures (data, not code). |
| `scripting`                                                                                                                                             | Runs SYP's bundled page agent inside the service tab the user enabled and calls it to read or write playlists.                                                                                                                                                     |
| `storage`, `unlimitedStorage`                                                                                                                           | Settings, resumable jobs (playlists being transferred) and the local match cache. Large libraries can exceed the default quota.                                                                                                                                    |

**Remote code:** "No, I am not using remote code." (From Spotify's CDN SYP reads request signatures, which are data; it never runs them.)

## Data-use disclosures (Privacy practices tab)

- **Data collected.** Nothing reaches the developer. The form also covers data an extension only handles, so to be conservative tick these two and nothing else:
  - _Authentication information_: SYP uses the session of the web player the user is logged into (request headers and cookies of that page) to talk to that same service. It stays in the page and is not stored.
  - _Website content_: the playlists the user selects are read, kept in local extension storage while a copy runs, and written to the service the user chose.
- **Certifications: all three are true.**
  1. No sale or transfer of user data to third parties outside the approved use cases.
  2. No use or transfer for purposes unrelated to the single purpose.
  3. No use or transfer to determine creditworthiness or for lending.
- **Reviewer note:**

```
No SYP account exists. To test without any music account: open SYP, choose "Choose a file…" and pick a text file with one "Artist - Title" per line, then Next, "CSV", Next, Next, Start, "Download CSV".

To test a copy: log in to open.spotify.com and music.youtube.com, open SYP, press "Allow access" on both, pick a small playlist, choose the other service as destination, then Start. New playlists are private by default.

The scripts injected into a service's tab are bundled in the package (spotify-agent.js, ytmusic-agent.js, apple-agent.js, amazon-agent.js, content-scripts/spotify-sniffer.js). They run in the page's main world because the requests must carry the page's own session. They run only on services the user enabled, and no data goes to the developer: there is no SYP server. Source code: https://github.com/lgibelli/syp
```

## Graphic assets (`store-assets/`)

| Store field                | File                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Icon (128×128)             | `public/icon/128.png`                                                                                              |
| Screenshots (1280×800)     | `screenshot-1-choose-playlists-1280x800.png`, `screenshot-2-review-1280x800.png`, `screenshot-3-done-1280x800.png` |
| Small promo tile (440×280) | `promo-small-440x280.png`                                                                                          |

The screenshots show the real extension with invented playlists, artists and songs. Regenerate everything with `npm run build && npm run store:assets` (about two minutes).

## Branding

SYP uses its own name and icon. Service names appear as plain text only; no service logos are used.
