# Web Scrobbler Connector Studio

A local desktop workbench built with **Electron, React, TypeScript, and Node.js** that streamlines resolving open connector requests for [`web-scrobbler/web-scrobbler`](https://github.com/web-scrobbler/web-scrobbler) — from browsing the target music site and detecting live DOM selectors to committing formatted TypeScript and opening Pull Requests.

---

## Features

* **Local Repository Setup & Sync** — Clones `web-scrobbler/web-scrobbler`, configures `upstream`, links (or creates) your GitHub fork as `origin`, and fast-forwards the default branch.
* **Connector Request Queue** — Fetches open issues labeled `connector,request` (excluding Pull Requests) with automatic target URL extraction, search filtering, and **Newest / Oldest** sorting.
* **In-Window Browser Pane (`<webview>`)** — Loads external radio and music sites without `X-Frame-Options` or CSP iframe blocks, keeps popup players inside the same pane with working **Back / Forward / Reload** navigation, and resets cleanly when switching issues.
* **Local-First Pattern Recognition + Gemini API Failsafe**
  * **Local Engine (0 API calls):** Runs 15+ known audio/radio player fingerprints (AzuraCast, AmplitudeJS, Centova Cast, Sonaar, Radio.co, Radiojar, RadioKing, Live365, jPlayer, MediaElement.js, Plyr, etc.), `navigator.mediaSession` and `document.title` oracle matching, and scored player-container heuristics directly against the live DOM.
  * **Gemini Failsafe (`@google/genai`):** Automatically falls back to Gemini using few-shot conventions read from your local `web-scrobbler` clone whenever local confidence is below 75% (with a one-click **Retry w/ Gemini** button and selectable engine mode in Settings).
* **Always-On Live In-Pane Selector Check** — Continuously evaluates your generated (or manually edited) connector selectors against the live playing site inside the app, auto-updating on song changes and displaying live **Artist**, **Track**, **Album**, **Artwork**, **Playing/Paused** state, and a **Detected Tracks** history.
* **Automatic Formatting & Branching** — Scaffolds `src/connectors/<site-slug>.ts` and patches `src/core/connectors.ts` on a dedicated `connector/<site-slug>-<issue-number>` branch, automatically running `web-scrobbler`'s Prettier and ESLint autofix before committing.
* **Single & Batch Pull Requests** — Push and open one customized PR or use **Pull Request for All** to push every confirmed connector branch and open its PR in one click, with a copyable **Logs & Output** drawer.

---

## Download Portable Binaries

Pre-built portable executables for **Windows** and **Linux** are published on the [Releases](../../releases) page:

* **Windows (Portable `.exe`):** Download `Web Scrobbler Connector Studio <version>.exe` and double-click to run (no installation required).
  > *Note: Because the binary is unsigned, Windows SmartScreen may show a one-time warning — click **More info → Run anyway**.*
* **Linux (Portable `.AppImage`):** Download the `.AppImage`, make it executable, and run:
  ```bash
  chmod +x "Web Scrobbler Connector Studio-*.AppImage"
  ./"Web Scrobbler Connector Studio-*.AppImage"
  ```

---

## Prerequisites

The portable binaries bundle Electron, Chromium, and the UI out of the box. To clone, lint, commit, and push to `web-scrobbler`, you will need:

1. **Git** installed and available on your `PATH`.
2. **Node.js 20+ & npm** (used by `web-scrobbler`'s Husky pre-commit Prettier/ESLint checks; `pnpm` if your clone uses `pnpm-lock.yaml`).
3. **GitHub Personal Access Token (Classic PAT — `ghp_...`)**
   * Go to **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**.
   * Check **`public_repo`** (under `repo`) and **`workflow`** *(needed if your fork is behind upstream commits that touched `.github/workflows/*`)*.
   * *(Classic PATs are recommended over Fine-grained PATs for opening cross-fork Pull Requests against `web-scrobbler/web-scrobbler`.)*
4. **Gemini API Key** *(optional if using Local Pattern Recognition Only mode; recommended as the failsafe analyzer)*.

---

## Workflow

1. **Configure Settings** — Click the gear icon (top right) and set your local `web-scrobbler` directory, GitHub Classic PAT, Gemini API key / model, and preferred **Analysis Engine** (*Local Pattern Recognition → Gemini API Failsafe* is the default).
2. **Clone / Sync Repo** — Click **Clone / Sync Repo** to clone or update your local `web-scrobbler` checkout and link your GitHub fork.
3. **Fetch Requests** — Click **Fetch Connector Requests** to populate the queue.
4. **Play & Analyze** — Select an issue to open the site in the center browser pane, dismiss cookie banners, start playing music, and click **I'm Playing Music — Analyze & Generate**.
5. **Verify Live Detection** — Watch the **Live In-Pane Selector Check** card in the right panel update live as tracks play and change. Tweak selectors directly in the TypeScript editor if needed and click **Save** (or **Retry w/ Gemini**).
6. **Confirm & Commit** — Check **Confirm Fix Works** and click **Stage & Commit** (Prettier & ESLint run automatically before committing).
7. **Create Pull Request(s)** — Click **Create Pull Request** in the top bar to submit a single customized PR or **Push & Create All PRs** for all committed connectors at once.

---

## Development & Building from Source

```bash
git clone https://github.com/anthortic/web-scrobbler-connector-studio.git
cd web-scrobbler-connector-studio

npm install
npm run typecheck
npm run dev
```

### Build Distributable Binaries

* **Windows** (outputs portable `.exe` and NSIS installer to `release/`):
  ```bash
  npm run dist:win
  ```
* **Linux** (outputs `.AppImage` and `.deb` to `release/`):
  ```bash
  npm run dist:linux
  ```
* **Automated Multi-OS GitHub Releases:** Pushing a version tag triggers `.github/workflows/release.yml` to build both Windows and Linux binaries and attach them to a GitHub Release:
  ```bash
  git tag v1.0.0
  git push origin v1.0.0
  ```

---

## Privacy & Local Storage

All settings (local repo path, GitHub PAT, Gemini API key, and per-issue branch state) are stored strictly on your own machine via `electron-store` (e.g., `%APPDATA%\web-scrobbler-connector-studio\` on Windows or `~/.config/web-scrobbler-connector-studio/` on Linux). Credentials are never committed to the repository and are only sent directly to the GitHub API and Google Gemini API when invoked by you.
