# WatchPulse ⚡
### The Private, Keyboard-First Chaturbate Cam Monitor, Auto-DVR & Watchlist Studio

[![License: CC0-1.0](https://img.shields.io/badge/License-CC0_1.0-lightgrey.svg)](https://creativecommons.org/publicdomain/zero/1.0/)
[![Latest Release](https://img.shields.io/badge/Release-v4.0.1-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

> **WatchPulse** is a fast, clean, and completely private Windows desktop application designed to track your favorite Chaturbate models, record live streams automatically in the background (Auto-DVR), preview cams silently, manage recordings in a built-in Local Vault, and organize models into custom playlists with easy hotkeys and drag-and-drop boards.
>
> 🔒 **100% Offline & Private:** No accounts, no sign-ins, and no cloud tracking. All your watchlists, recordings, snapshots, and settings are stored locally on your own computer.

---

## ⚡ Quick Download & Getting Started

Getting started takes less than a minute:

1. Go to the **[Latest Release (v4.0.1)](https://github.com/PsychoBear10/WatchPulse/releases/latest)**.
2. Download your preferred version:
   - **`WatchPulse-4.0.1-Setup.exe`** *(Recommended)* — Quick installer that creates a desktop shortcut, remembers window position, and keeps your data intact across updates.
   - **`WatchPulse-4.0.1-Portable.exe`** — Portable version. Just double-click to run without installing anything.
3. Open the app, paste a few model usernames or profile links, and you're ready to go!

---

## ✨ What WatchPulse Does (In Plain English)

### 🔴 Real-Time Live Cam Monitor & Multi-Stream Watch Wall
- **100% Accurate Status Polling:** Direct integration with Chaturbate's native roomlist API plus automated direct verification so you never miss when a saved model goes live.
- **Multi-Stream Watch Wall:** View multiple active live streams side-by-side in a clean multi-stream grid with hardware-safe GPU decoder protections.
- **Auto-Drop Offline:** Automatically clears tiles when a stream ends so your wall only shows active cams.
- **Muted, Fast Stream Previews:** Click any model to open a silent, isolated live preview stage without ads or accidentally blasting audio.

### 🎥 Crash-Safe Auto-DVR (Set & Forget Recording)
- **Full Audio + Video Background Capture:** Automatically records favorite models the moment they go live—even when preview tiles are muted or WatchPulse is minimized.
- **Power-Failure Safe:** Records into crash-safe `.ts` staging files and losslessly converts finished streams into fast-seeking `.mp4` videos (with automatic startup recovery if power cuts out).
- **Per-Model & Tier Rules + Guardrails:** Toggle Auto-DVR per model or across entire tiers, with built-in limits for max concurrent recordings, quality caps (`Source` / `1080p` / `720p` / `480p`), Vault GB caps, and free disk space safety floors.

### 🎞️ Local Vault & Lossless Clip Trimmer
- **Model-First Media Directory (`Ctrl + 5`):** Browse big liquid-glass cards for every model showing hero thumbnails, storage size, `Rec · Clips · Snaps` counts, and pulsing `● REC` indicators.
- **Per-Model Media Workspace:** Click any model to jump straight into her dedicated **Recordings**, **Clips**, and **Snapshots** tabs.
- **Hover-to-Scrub & Built-In Clip Editor:** Preview 6-frame storyboards on hover, jump to viewer spikes or manual bookmarks, step frame-by-frame, and export lossless `[In / Out]` MP4 highlight clips.

### 📸 Hands-Free Smart Auto-Thumbnailer
- **Automatic Snapshots:** Periodically captures clean preview snapshots whenever models go Public Live (skipping connecting/intro screens) and automatically sets fresh card avatars—or lock your favorite image with 1-click **Primary Thumbnail Pinning**.

### 📋 Full Model Case File & Rapid Sorting
- **Model Telemetry Case File:** View a model's live room status, 30-day broadcast hours, active days, peak streaming window, confidence predictions, lifecycle/retention countdowns, and Vault storage summary—all cleanly in one profile view.
- **Keyboard Flashcard Sorting (Triage Deck):** Cycle through models like a deck of cards and press a single key to sort them into custom playlists.
- **Visual Kanban Board & Master Grid:** Drag and drop models between playlist columns or search/bulk-edit everything in the Data Grid.
- **Smart Re-Sort & Inactive Badges:** Spreads periodic re-sort reminders evenly day-by-day, marks 14+ day inactive models with pink **`2w+`** badges, and auto-demotes 30+ day inactive **`1mo+`** models to your Inbox.

### 🖥️ Windows System Tray & Silent Startup
- **Background Tray Daemon:** Minimizing hides WatchPulse cleanly into the Windows System Tray while keeping Auto-DVR, live polling, and Auto-Thumbnailer running at full speed.
- **Optional Silent Boot Start:** Launch automatically in the background (`--tray-boot`) when Windows starts.

### 📊 Peak Hours Schedule Matrix & Smart Forecasts
- **7×24 Broadcast Heatmap (`Ctrl + M`):** Interactive matrix showing aggregated 30-day broadcast volume and density across every hour of the week to pinpoint when your favorites stream most.
- **"Usual" Window Badges:** Shows live confidence badges (e.g., **"Usual · 85%"**) when a model is currently within their typical streaming hours.

### 🎨 Apple-Style Liquid Glass & Organic Mesh Aura
- **Liquid Glass Aesthetic:** Sleek frosted acrylic panels with 28px blur, smooth squircle corners, and GPU-accelerated ambient background orbs with 0% CPU impact.
- **Apple iMac-Style Window Chrome:** Authentic traffic light window controls (🔴 Close, 🟡 Minimize, 🟢 Maximize) with automatic window position & size memory across launches.
- **Three Themes:** Switch with one click between **Dark** (Midnight Obsidian), **Grey** (Space Gray Studio), or **Light** (Ice Glass).

---

## ⌨️ Useful Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + 1` | Switch to **Live Monitor** (Grid, Watch Wall & Stage) |
| `Ctrl + 2` | Switch to **Triage Deck** (Rapid Hotkey Sorter) |
| `Ctrl + 3` | Switch to **Visual Board** (Drag-and-Drop Kanban) |
| `Ctrl + 4` | Switch to **Master Data Grid** |
| `Ctrl + 5` | Switch to **Local Vault** (Recordings, Clips & Snapshots) |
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

This project is dedicated to the public domain under the [Creative Commons Zero v1.0 Universal (CC0 1.0)](https://creativecommons.org/publicdomain/zero/1.0/) license. You are free to copy, modify, distribute, or run it, even for commercial purposes, without asking permission. See the [LICENSE](LICENSE) file for details.
