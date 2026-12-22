import { browser } from 'wxt/browser';
import { PRIVACY_URL, REPO_URL as REPO } from './links';

/** The AGPL-3.0 "Appropriate Legal Notices" live here. */
export function AboutView() {
  const version = browser.runtime.getManifest().version;
  return (
    <div>
      <h1>About SYP</h1>
      <div class="card stack">
        <p>
          <strong>SYP - Sync Your Playlists</strong> version {version}
          <br />
          Copyright (C) 2026 Luca G. (github.com/lgibelli) and contributors.
        </p>
        <p>
          This program comes with <strong>ABSOLUTELY NO WARRANTY</strong>. This is free software,
          and you are welcome to redistribute it under the terms of the{' '}
          <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
            GNU Affero General Public License, version 3
          </a>
          . The complete license text ships with the source code.
        </p>
        <p>
          Source code:{' '}
          <a href={REPO} target="_blank" rel="noreferrer">
            {REPO}
          </a>
        </p>
      </div>
      <div class="card stack">
        <h2>Privacy</h2>
        <p>
          SYP has no server, no account and no telemetry. It works inside the web players you are
          already logged into and talks only to those services, with your own session, when you ask
          it to. Your playlists, matches and settings stay in your browser's local storage.
        </p>
        <p>
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
            Read the full privacy policy
          </a>
        </p>
      </div>
      <div class="card stack">
        <h2>Not affiliated</h2>
        <p>
          SYP is an independent project and is not affiliated with, endorsed by, or sponsored by
          Spotify, Google/YouTube, Apple or Amazon. All trademarks belong to their respective
          owners.
        </p>
        <p class="small muted">
          The services' terms generally discourage automated access. SYP acts only on your own data,
          at your request, and paces its requests gently to stay well within normal use. Use it at
          your own risk.
        </p>
      </div>
      <div class="card stack">
        <h2>Credits</h2>
        <ul>
          <li>
            <a href="https://github.com/sigma67/ytmusicapi" target="_blank" rel="noreferrer">
              ytmusicapi
            </a>{' '}
            (MIT): the reference for YouTube Music request and response shapes.
          </li>
          <li>
            <a
              href="https://github.com/linsomniac/spotify_to_ytmusic"
              target="_blank"
              rel="noreferrer"
            >
              spotify_to_ytmusic
            </a>{' '}
            (CC0): the album-first matching idea and test data.
          </li>
          <li>Built with WXT, Preact, idb and zod.</li>
        </ul>
      </div>
    </div>
  );
}
