# WatchPulse ⚡
### The Private, Keyboard-First Chaturbate Cam Monitor, Auto-DVR Recorder & Watchlist Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v4.1.5-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

> **WatchPulse** is a fast, modern, and completely private Windows desktop application built for Chaturbate users and cam archivists. Monitor live cams in real time, record streams automatically in the background (Auto-DVR), scrub previews silently on a multi-cam Watch Wall, manage recordings & external VODs in a built-in Local Vault, and sort models effortlessly with two-column decision cards, strike reviews, and drag-and-drop boards.
>
> 🔒 **Local-First & Private:** All your watchlists, DVR recordings, snapshots, chapters, and preferences live right on your own PC—no account logins or cloud dependencies required.

---

## ⚡ Quick Download & Getting Started

Getting started takes less than a minute:

1. Go to the **[Latest Release (v4.1.5)](https://github.com/PsychoBear10/WatchPulse/releases/latest)**.
2. Download your preferred version:
   - **`WatchPulse-4.1.5-Setup.exe`** *(Recommended)* — Quick installer with native app icons, desktop shortcut, window position memory, and seamless in-place updates.
   - **`WatchPulse-4.1.5-Portable.exe`** — Portable version. Just double-click to run without installing anything.
3. Open the app, paste a few model usernames or profile links, and you're ready to go!

---

## 🎨 Design Overhaul & Dynamic Floating Aura Background

WatchPulse v4.1.5 features a complete visual overhaul centered on clarity, speed, and visionOS-inspired depth:

- **Dynamic 6-Node Floating Mesh Aura:** A living, atmospheric multi-node radial mesh background (Electric Cyan, Royal Azure, Cosmic Violet, Neon Magenta, Emerald Aurora, and Central Mesh Nexus + specular top rim) drifting across smooth 22s–32s GPU-accelerated harmonic cycles.
- **Theme-Crafted Palettes & Zero-Lag Performance:** Custom aura palettes adapt automatically to **Dark** (Midnight Obsidian), **Grey** (Space Gray Studio), and **Light** (Ice Glass) themes—using pre-softened radial gradients that pause automatically when minimized to the System Tray and switch gracefully to low-blur mode if the GPU resets.
- **28px Liquid Glass & iMac-Style Window Chrome:** Frosted acrylic panels, squircle cards, high-contrast status pills, and circular traffic-light window controls (🔴 Close / Fullscreen, 🟡 Standard Maximize, 🟢 Complete Fullscreen) with automatic window position & size memory.
- **Clean Analytical Model Case File:** Redesigned two-column profile dossier with four dedicated tabs (**Overview**, **Activity**, **Performance Strikes**, and **Media Analytics & Links**), computed archetypes, 7d vs 30d momentum, tier benchmarks, and Prev/Next stepping.

---

## ✨ What WatchPulse Does (In Plain English)

### 🏠 Home Case File Hub & Workspace Memory
- **Default Home Directory (`Ctrl + H` / `Ctrl + 0`):** Launches into a visual 16:9 liquid-glass card grid with **Regular / Compact** density toggles, hover storyboard frame scrubbing, and quick `Live`, `Usual`, `Due`, and `DVR` filters (plus `Offline Longest` & `Newly Added` sorting).
- **Model Case Files:** Click any card to inspect live room status, active DVR state, 30-day broadcast hours, peak schedule windows, consistency index, lifecycle/retention countdowns, strike ledger, and Vault footprint—backed by a **4-source schedule & activity verification engine** (Chaturfier, WebCamStats, Statbate, and opportunistic CBExplorer).
- **Persisted Workspace State:** Search queries, filters, sort dropdowns, Grid column counts, and collapsed sidebar tiers persist automatically across tab switches.

### 🔴 Real-Time Live Cam Monitor, Watch Wall & Background Stage
- **100% Accurate Status Polling:** Direct integration with Chaturbate's native roomlist API plus automated direct verification so you never miss when a saved model goes live.
- **Clean Live Grid & Multi-Stream Watch Wall:** Dedicated top-right Record toggle on Grid tiles with direct Case File access; Watch Wall streams up to 24 active cams side-by-side with **Auto-Drop Offline**, instant **Vault Snapshot**, and unmuted **PiP** header buttons.
- **Background Stage Audio (`Keep in Bg`) & Back/Next Cycling:** Keep Stage streams playing smoothly with audio while browsing other tabs, and hop forwards or backwards through visible models using Stage **Back / Next** controls.

### 🎥 Zero-Lag Crash-Safe Auto-DVR (Set & Forget Recording)
- **Full Audio + Video with Zero Audio Drift:** Captures live HLS streams in the background (even when tiles are muted or minimized) using WatchPulse's built-in loopback HLS relay, clock-preserved capture, and sample-locked AAC finalization.
- **Power-Failure Safe:** Writes into crash-safe `.ts` staging files named cleanly in local time (`DD-MM-YY (HH-MM).mp4`) and losslessly converts finished streams into fast-seeking `.mp4` videos with automatic startup recovery after power loss.
- **Per-Model & Tier Rules + Guardrails:** Toggle Auto-DVR per model or across entire tiers, override **DVR Recording Quality Caps** (`Global Default` / `Source` / `1080p` / `720p` / `480p`) per model, view live `MB/min` write burn-rate readouts, and enforce global limits for max concurrent recordings, Vault GB caps, and free disk space safety floors.
- **Live Finalization Progress & Auto-Chapters:** Track real-time A/V sync, `.ts → .mp4` remuxing, and storyboard progress bars right in the top DVR popover and Vault, with automatic viewer-spike chapter markers.

### 🎞️ Model-First Local Vault, Batch Tools & Smooth Clip Trimmer
- **Model Directory (`Ctrl + 5`):** Browse fast-indexed liquid-glass Model Vault Cards with hero thumbnails, hover storyboard scrubbing, storage usage, `Rec · Clips · Snaps` counts, **Regular / Compact** density toggle, and pulsing `● REC` indicators. Clicking any model opens her dedicated **Recordings**, **Clips**, **Snapshots**, and **External VOD** workspace.
- **Batch Select & Cleanup:** Multi-select Recordings, Clips, or Snapshots to **Select All**, **Star / Unstar**, **Delete Selected**, or bulk **Delete Unstarred** in one click.
- **External VOD, Native `mega.nz` & Chapter Datafiles:** Stream online video URLs, local PC files, or `mega.nz` links/embeds directly inside WatchPulse's built-in player, download online VODs in the background, and export/link portable `.chapters.json` chapter datafiles alongside cloud links.
- **Ranged Video Chapters & Instant Copy Trimmer:** Add `Start → End` Video Chapters with scene descriptions, step frame-by-frame, preview smooth **20-tile hover storyboards**, and trim highlight clips using a smooth dual-handle timeline with **Instant Copy** (lossless, near-zero CPU) or optional exact re-encoding.
- **Smart Auto-Prune, Vault Hygiene & Trash Cascade Cleanup:** Protects starred media and clips using a smart 4-tier auto-prune priority order, sweeps orphan sidecars/stale staging files cleanly, safely removes Vault folders when permanently deleting trashed models, alerts when storage nears capacity, and tracks **Backed Up** status alongside an arrow-key Snapshot Lightbox.

### 📸 Hands-Free Smart Auto-Thumbnailer
- **Automatic Snapshots:** Periodically captures clean 16:9 preview snapshots whenever models go Public Live (at configurable `10m`–`120m` intervals, skipping intro screens) and promotes fresh card avatars—while **Pinned** and **Starred** snapshots stay protected from rolling retention limits.

### 🗂️ Two-Column Rapid Triage, Strike System & Custom Playlists
- **Uniform Two-Column Decision Card:** Combines a true 16:9 hover-scrubbable visual card on the left with compact stats, standing/strike breakdown, `Keep` (`K` / `Enter`), and single-key playlist sorting on the right—opening to **Review Queue (Due + Strikes)** by default.
- **Opposite-Canceling Strike System (`+1` / `-1`):** Log quick positive or negative strike reasons in Model Case Files with custom per-playlist `+Promote At` / `-Demote At` thresholds and human-confirmed Verdict promotions/demotions.
- **Strict 1mo+ Auto-Demotion & 1-Click Return Restore:** Models offline for 14+ days show a pink **`2w+`** badge; models hitting 30+ days inactive earn a red **`1mo+`** badge and auto-demote to Unsorted with a **`Previously: <Playlist>`** origin badge and **1-click `Restore to <Playlist>`** button if they come back online.
- **Visual Kanban Board & Master Grid:** Drag and drop models between playlist columns or search/bulk-edit everything in the Data Grid.

### 🖥️ Windows System Tray, In-App Release Notes & Diagnostics
- **Background Tray Daemon:** Minimizing hides WatchPulse cleanly into the Windows System Tray while keeping Auto-DVR, live polling, and Auto-Thumbnailer running at full speed.
- **Optional Silent Boot Start:** Launch silently inside the System Tray (`--tray-boot`) when Windows starts.
- **In-App Release Notes & Update Checker:** Checks GitHub Releases (`PsychoBear10/WatchPulse`) for new versions with an in-app **Release Notes** viewer, plus a rolling 2-hour redacted diagnostic log exporter in Settings → Advanced for fast troubleshooting.

---

## ⌨️ Useful Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + H` or `Ctrl + 0` | Switch to **Home** (Case File Directory) |
| `Ctrl + 1` | Switch to **Live Monitor** (Grid, Watch Wall & Stage) |
| `Ctrl + 2` | Switch to **Triage Deck** (Rapid Hotkey Sorter) |
| `Ctrl + 3` | Switch to **Visual Board** (Drag-and-Drop Kanban) |
| `Ctrl + 4` | Switch to **Master Data Grid** |
| `Ctrl + 5` | Switch to **Local Vault** (Recordings, Clips, Snapshots & External VOD) |
| `Ctrl + M` | Toggle **Peak Hours Schedule Matrix** |
| `Ctrl + T` | Open **Tier & Playlist Manager** |
| `Ctrl + I` / `Ctrl + E` | **Import** / **Export** watchlists |
| `Ctrl + F` or `/` | Quick search models anywhere on the Kanban board |
| `K` or `Enter` | **Keep** current model in Triage Deck |
| `Space` | Skip to next model in Triage Deck |
| `Z` or `Backspace` | Undo last sort action |

---

## 🛠️ For Developers & Building from Source

If you want to modify WatchPulse or run it directly from source code:

### Requirements
- **Node.js** (v20 or newer recommended)
- **npm**
- **FFmpeg** *(optional for development; auto-detected or configurable in Settings for Auto-DVR & Clip Trimming)*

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
