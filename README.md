# WatchPulse ⚡
### Private Chaturbate Auto-DVR Recorder, Auto-Snapshot Tracker, Watch Wall & Model-Wise Media Vault

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v5.0.1-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

> **WatchPulse** is a private, standalone Windows desktop studio built for Chaturbate users and cam archivists to **build, record, and organize your own personal, model-wise media catalogue locally on your PC**.
>
> Automatically record live streams in the background (**Auto-DVR**), capture periodic live **Snapshots**, watch up to 24 live cams side-by-side on a **Multi-Cam Watch Wall**, filter your catalogue by synced live `#tags`, and manage every recording, clip, snapshot, and external VOD inside a dedicated **per-model Local Vault**—wrapped in a liquid-glass interface with a dynamic 6-node floating aura background.
>
> 🔒 **100% Local & Built by You:** WatchPulse does **not** include, host, or stream any pre-built model directory or cloud content. Everything lives strictly on your own computer—your watchlist, your recordings, your snapshots, your rules.

---

## ⚡ Quick Download & Getting Started

Getting started takes less than a minute:

1. Go to the **[Latest Release (v5.0.1)](https://github.com/PsychoBear10/WatchPulse/releases/latest)**.
2. Download your preferred version:
   - **`WatchPulse-5.0.1-Setup.exe`** *(Recommended)* — Quick installer with native app icons, desktop shortcut, window position memory, and seamless in-place updates.
   - **`WatchPulse-5.0.1-Portable.exe`** — Portable version. Just double-click to run without installing anything.
3. Launch WatchPulse, follow the optional **Interactive Spotlight Tour** (or skip anytime), paste the Chaturbate usernames or profile links you want to follow, and start building your private library.

---

## 🎥 Core Capabilities

### 1. Crash-Safe Background Auto-DVR (Set & Forget Recording)
- **Full Audio + Video Capture:** Records live HLS streams in the background—even when preview tiles are muted on screen or WatchPulse is minimized to the System Tray.
- **Zero-Lag Audio Sync:** Uses WatchPulse's built-in loopback HLS relay, clock-preserved capture, and sample-locked AAC finalization so recordings and trimmed clips stay tightly synced.
- **Power-Failure Safe Pipeline:** Captures into crash-proof `.ts` staging files named cleanly in local time (`DD-MM-YY (HH-MM).mp4`) and losslessly converts completed streams into fast-seeking `.mp4` files (automatically recovering interrupted `.ts` captures after unexpected shutdowns).
- **Per-Model Quality Overrides & Guardrails:** Toggle Auto-DVR per model or across entire playlists, override recording quality caps per model (`Global Default` / `Source` / `1080p` / `720p` / `480p`), watch live `MB/min` write burn-rates and `.ts → .mp4` remux progress bars, and enforce disk safety floors and Vault GB caps.
- **Automatic Viewer-Spike Chapters:** Drops chapter markers automatically during exciting viewer spikes so long recordings are effortless to navigate later.

### 2. Hands-Free Smart Auto-Snapshots & Pin Protection
- **Periodic Live Snapshots:** Automatically captures clean `16:9` snapshots whenever models on your list go Public Live—skipping initial connecting/intro frames and running at your chosen interval (`10m`–`120m`).
- **Auto-Updated Card Avatars & Pin Lock:** Promotes fresh live snapshots as model cover cards across your catalogue, or lock your favorite image permanently with 1-click **Primary Thumbnail Pinning**.
- **Protected Favorites:** **Pinned** and **Starred** snapshots are automatically excluded from rolling retention caps so your best shots are never rotated out.

### 3. Your Own Model-Wise Media Catalogue & Local Vault
- **Model-First Media Directory:** Every model you track gets her own clean liquid-glass Vault card showing her hero thumbnail, 20-tile hover storyboard scrub preview, total storage used, `Rec · Clips · Snaps` counts, and pulsing `● REC` status.
- **Dedicated Per-Model Workspace:** Click any model to open her personal media library organized into four clean tabs:
  - **Recordings:** Full DVR captures with live finalization status, renaming, and scene chapter lists.
  - **Clips:** Highlight exports trimmed cleanly from your recordings.
  - **Snapshots:** High-res auto-captured and manual shots with an arrow-key Lightbox viewer.
  - **External VOD:** Link local PC video files, online video URLs, or `mega.nz` embeds directly inside WatchPulse's built-in player—or download online VODs in the background with live progress bars.
- **YouTube-Style Vault Player & PiP:** Control playback smoothly in normal or fullscreen view (`Space` to play/pause, `←/→` for `±5s`, `↑/↓` for `±5%` volume) with a native **Picture-in-Picture** toggle.
- **Smooth Dual-Handle Clip Trimmer & Ranged Chapters:** Add `Start → End` Video Chapters with scene descriptions, step frame-by-frame, preview **20-tile hover storyboards**, and export highlight clips using **Instant Copy** (lossless, near-zero CPU) or optional exact re-encoding.
- **Batch Cleanup, Purge Queue & Cloud Backup Tracking:** Multi-select items for batch *Star / Unstar* or *Delete Unstarred*, mark items as **Backed Up**, export/link portable `.chapters.json` datafiles alongside cloud links, and let WatchPulse's **4-tier Smart Auto-Prune** + **Vault Hygiene Sweep** protect clips and starred media while keeping disk space healthy.

### 4. Multi-Cam Watch Wall, Revamped Live Sidebar & Background Stage
- **Real-Time Live Status & Live Room `#Tags`:** Direct integration with Chaturbate's native roomlist API plus automated direct verification—automatically syncing live Chaturbate room `#tags` alongside your manual tags for instant `#tag` filtering.
- **Compact 3-Zone Live Sidebar:** Toggle between `Live | All`, cycle sort order (`Viewers` / `30d Hours` / `A–Z`), pin models to the **Recording Now** drawer, and hover any row for quick **Pin to Wall**, **Audio PiP**, or **Case File** actions.
- **24-Stream Multi-Cam Watch Wall:** Monitor up to 24 active streams simultaneously with hardware-safe decoder protections, **Auto-Drop Offline** (automatically clearing finished rooms), instant **Vault Snapshot**, and unmuted **Picture-in-Picture (PiP)** tile buttons.
- **Background Stage Audio (`Keep in Bg`):** Keep a Stage stream playing smoothly with audio while browsing your Vault or Case Files, with **Back / Next** cycling and a quick-return Stage pill in the top bar.

### 5. Analytical Model Case Files & Personal Library Organization
- **Home Directory:** Launches into a visual `16:9` liquid-glass directory of your personal model catalogue with **Regular / Compact** density toggles, hover frame scrubbing, `#Tag` search picker, and quick `Live`, `Usual`, `Due`, and `DVR` filters.
- **Two-Column Model Case File:** Click any model to inspect her added date, live status, 30-day broadcast hours, 7×24 activity heatmaps, behavioral archetypes, 7d vs 30d momentum, consistency score, strike history linked to Playlist Rank, and Vault storage footprint—backed by a 4-source schedule engine (*Chaturfier*, *WebCamStats*, *Statbate*, and opportunistic *CBExplorer*).
- **Schedule Matrix with Auto-DVR Highlights:** Highlights hour slots containing Auto-DVR active models with crisp rose-red borders, Auto-DVR counts in tooltips, and DVR badges in the slot inspector.
- **Playlists, Kanban Board & Triage Deck:** Keep large lists tidy using custom playlists, drag-and-drop **Visual Kanban Boards**, **Master Data Grid**, **Strike Reviews**, **Two-Column Triage Deck**, and automatic `2w+` / `1mo+` offline badges with 1-click playlist restore when returning models go live again.

---

## 🎨 Design Overhaul & Dynamic Floating Aura

WatchPulse v5.0.1 pairs studio-grade media archiving with a modern aesthetic:

- **Dynamic 6-Node Floating Mesh Aura:** Six glowing radial mesh orbs (*Electric Cyan*, *Royal Azure*, *Cosmic Violet*, *Neon Magenta*, *Emerald Aurora*, and a *Central Atmospheric Nexus* + specular top rim) drift softly behind frosted glass panels on smooth `22s–32s` GPU-accelerated harmonic cycles.
- **Theme-Safe Liquid Bars & High-Contrast Pills:** Sub-headers (`.liquid-bar`), native dropdowns, and pastel status/confidence/`#tag` pills adapt cleanly across **Dark** (Midnight Obsidian), **Grey** (Space Gray Studio), and **Light** (Ice Glass).
- **Zero-Lag GPU Smarts:** Built from pre-softened radial gradients that pause automatically when minimized to the System Tray and gracefully step down to a clean low-blur fallback if the GPU resets.
- **iMac-Style Window Chrome & Silent Tray Boot:** Circular traffic-light window controls (🔴 Close / Fullscreen, 🟡 Standard Maximize, 🟢 Complete Fullscreen), persistent window size/position memory, true silent Windows System Tray startup (`--tray-boot` without popping open on login), built-in GitHub release update alerts, and a **Bug Report / Feedback Form** shortcut in Settings → General.

---

## ⌨️ Vault Player & Modal Shortcuts

| Context | Shortcut | Action |
| :--- | :--- | :--- |
| **Vault Video Player** | `Space` | Play / Pause video |
| **Vault Video Player** | `←` / `→` | Seek `-5s` / `+5s` |
| **Vault Video Player** | `↑` / `↓` | Volume `+5%` / `-5%` |
| **Snapshot Lightbox** | `←` / `→` | Previous / Next snapshot |
| **Vault Player / Modals** | `Esc` | Close active player or modal |
| **Kanban Board** | `Ctrl + F` or `/` | Quick search models |
| **Triage Deck** | `K` / `Enter` | Keep / confirm model in deck |

---

## 🏷️ Versioning Standard (`vX.Y.Z`)

Starting with **v5.0.1**, WatchPulse follows a clear three-part versioning format:

- **`X` (Major Update):** Increments for major architecture, feature, or design milestones (`v5.0.1`).
- **`Y` (Minor Public Update):** Starts at `0` right after a Major Update and increments with each minor public release (`v5.1.1`, `v5.2.1`, ...).
- **`Z` (Developer Version):** Starts at `1` (`Z = 1` is the base developer version shared with each public release, incrementing internally for developer test builds before public shipping).

---

## 🛠️ For Developers & Building from Source

### Requirements
- **Node.js** (v20 or newer recommended)
- **npm**
- **FFmpeg** *(auto-detected or configurable in Settings for Auto-DVR & Clip Trimming)*

### Quick Setup

```bash
# 1. Install dependencies
npm install

# 2. Run unit tests
node scripts/run-tests.mjs

# 3. Start development server with hot-reload
npm run dev

# 4. Build Windows installer and portable .exe
npm run dist
```

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for full details.
