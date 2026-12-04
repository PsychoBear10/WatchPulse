# WatchPulse ⚡
### The Private, Keyboard-First Chaturbate Cam Monitor, Auto-DVR & Watchlist Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v4.0.7-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

> **WatchPulse** is a fast, clean, and completely private Windows desktop application designed to track your favorite Chaturbate models, record live streams automatically in the background (Auto-DVR), preview cams silently, manage recordings & external VODs (including native `mega.nz` embeds) in a built-in Local Vault, and organize models into custom playlists with easy hotkeys and drag-and-drop boards.
>
> 🔒 **100% Offline & Private:** No accounts, no sign-ins, and no cloud tracking. All your watchlists, recordings, snapshots, and settings are stored locally on your own computer.

---

## ⚡ Quick Download & Getting Started

Getting started takes less than a minute:

1. Go to the **[Latest Release (v4.0.7)](https://github.com/PsychoBear10/WatchPulse/releases/latest)**.
2. Download your preferred version:
   - **`WatchPulse-4.0.7-Setup.exe`** *(Recommended)* — Quick installer with native app icons, desktop shortcut, window position memory, and seamless in-place updates.
   - **`WatchPulse-4.0.7-Portable.exe`** — Portable version. Just double-click to run without installing anything.
3. Open the app, paste a few model usernames or profile links, and you're ready to go!

---

## ✨ What WatchPulse Does (In Plain English)

### 🏠 Home Case File Hub & Full Model Telemetry
- **Default Home Directory (`Ctrl + H` / `Ctrl + 0`):** Launches straight into a visual 16:9 liquid-glass card grid of your saved models, prioritizing pinned or auto-captured thumbnails, with quick `Live`, `Usual`, `Due`, and `DVR` filters.
- **Model Telemetry Case File:** Click any card to view live room status, active DVR state, 30-day broadcast hours, peak schedule windows, confidence predictions, lifecycle/retention countdowns, and Vault storage stats—without visual clutter.

### 🔴 Real-Time Live Cam Monitor, Watch Wall & Background Stage
- **100% Accurate Status Polling:** Direct integration with Chaturbate's native roomlist API plus automated direct verification so you never miss when a saved model goes live.
- **Multi-Stream Watch Wall:** View up to 24 active live streams side-by-side with hardware-safe GPU protections and **Auto-Drop Offline** to automatically clear finished streams.
- **Background Stage Audio (`Keep in Bg`):** Keep Stage streams playing smoothly with audio while browsing other tabs, with a quick-return Stage pill right next to the top DVR indicator.
- **Picture-in-Picture & Silent Previews:** Open silent isolated previews or pop out a sleek PiP window with 1-click Snapshot capture.

### 🎥 Zero-Lag Crash-Safe Auto-DVR (Set & Forget Recording)
- **Full Audio + Video with Zero Audio Drift:** Captures live HLS streams in the background (even when tiles are muted or minimized) using clock-preserved capture and sample-locked AAC finalization.
- **Power-Failure Safe:** Writes into crash-safe `.ts` staging files named cleanly in local time (`DD-MM-YY (HH-MM).mp4`) and losslessly converts finished streams into fast-seeking `.mp4` videos with automatic startup recovery after power loss.
- **Per-Model & Tier Rules + Guardrails:** Toggle Auto-DVR per model or across entire tiers, with built-in limits for max concurrent recordings, quality caps (`Source` / `1080p` / `720p` / `480p`), Vault GB caps, and free disk space safety floors.

### 🎞️ Model-First Local Vault, External VODs & Smooth Clip Trimmer
- **Model Directory (`Ctrl + 5`):** Browse liquid-glass Model Vault Cards with hero thumbnails, storage usage, `Rec · Clips · Snaps` counts, and pulsing `● REC` indicators. Clicking any model opens her dedicated **Recordings**, **Clips**, **Snapshots**, and **External VOD** workspace.
- **External VOD & Native `mega.nz` Support:** Stream online video URLs, local PC files, or paste standard/embed/`<iframe>` `mega.nz` links directly inside WatchPulse's built-in player—or download online VODs in the background with live progress bars.
- **Ranged Video Chapters & Instant Copy Trimmer:** Add `Start → End` Video Chapters with scene descriptions, step frame-by-frame, and trim highlight clips using a smooth dual-handle timeline with **Instant Copy** (lossless, near-zero CPU) or optional exact re-encoding.
- **Purge Queue & Low-Storage Cloud Backup Reminders:** Get optional alerts when Vault storage approaches capacity, track what's **Backed Up**, link cloud VODs before cleanup, and browse snapshots with an arrow-key Lightbox.

### 📸 Hands-Free Smart Auto-Thumbnailer
- **Automatic Snapshots:** Periodically captures clean 16:9 preview snapshots whenever models go Public Live (skipping intro screens) and promotes fresh card avatars—while **Pinned** and **Starred** snapshots stay protected from rolling retention limits.

### 🗂️ Rapid Sorting & Custom Playlists (Triage Deck)
- **Keyboard Flashcard Sorting:** Cycle through models like a deck of cards and press a single key to sort them into custom playlists.
- **Visual Kanban Board & Master Grid:** Drag and drop models between playlist columns or search/bulk-edit everything in the Data Grid.
- **Smart Re-Sort & Inactive Badges:** Spreads periodic re-sort reminders evenly day-by-day, marks 14+ day inactive models with pink **`2w+`** badges, and auto-demotes 30+ day inactive **`1mo+`** models to your Inbox.

### 🖥️ Windows System Tray & Silent Startup
- **Background Tray Daemon:** Minimizing hides WatchPulse cleanly into the Windows System Tray while keeping Auto-DVR, live polling, and Auto-Thumbnailer running at full speed.
- **Optional Silent Boot Start:** Launch automatically in the background (`--tray-boot`) when Windows starts.

### 🎨 Apple-Style Liquid Glass, Themes & Window Controls
- **Liquid Glass & Live Organic Mesh Aura:** Frosted 28px acrylic panels with squircle corners and 60fps GPU-accelerated ambient background orbs.
- **Apple iMac-Style Window Chrome:** Circular traffic light window controls (🔴 Close / Fullscreen, 🟡 Standard Maximize, 🟢 Complete Fullscreen) with automatic window position & size memory.
- **Three Themes:** Switch with one click between **Dark** (Midnight Obsidian), **Grey** (Space Gray Studio), or **Light** (Ice Glass).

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
