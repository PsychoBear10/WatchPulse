# WatchPulse ⚡
### Private Chaturbate Auto-DVR Recorder, Auto-Snapshot Tracker, Watch Wall & Model-Wise Media Vault

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v5.1.1-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

> **WatchPulse** is a private, standalone Windows desktop studio built for Chaturbate users and cam archivists to **build, record, and organize your own personal, model-wise media catalogue locally on your PC**.
>
> Automatically record live streams in the background (**Auto-DVR**), capture periodic live **Snapshots**, watch up to 24 live cams side-by-side on a **Multi-Cam Watch Wall**, filter your catalogue by synced live `#tags`, and manage every recording, clip, snapshot, and external VOD inside a dedicated **per-model Local Vault**—wrapped in a 5-palette liquid-glass interface with 4 GPU-composited dynamic wallpapers and a 720ms circular radial theme reveal.
>
> 🔒 **100% Local & Built by You:** WatchPulse does **not** include, host, or stream any pre-built model directory or cloud content. Everything lives strictly on your own computer—your watchlist, your recordings, your snapshots, your rules.

---

## ⚡ Quick Download & Getting Started

Getting started takes less than a minute:

1. Go to the **[Latest Release (v5.1.1)](https://github.com/PsychoBear10/WatchPulse/releases/latest)**.
2. Download your preferred version:
   - **`WatchPulse-5.1.1-Setup.exe`** *(Recommended)* — Quick installer with native app icons, desktop shortcut, window position memory, and seamless in-place updates (auto-detected by the built-in updater).
   - **`WatchPulse-5.1.1-Portable.exe`** — Portable version. Just double-click to run without installing anything (auto-updates point directly to Portable builds).
3. Launch WatchPulse, follow the optional **Interactive Spotlight Tour** (or skip anytime), paste comma-separated Chaturbate usernames or profile links—with automatic pre-import account verification—and start building your private library.

---

## 🎥 Core Capabilities

### 1. Crash-Safe Background Auto-DVR (Set & Forget Recording)
- **Full Audio + Video Capture:** Records live HLS streams in the background—even when preview tiles are muted on screen or WatchPulse is minimized to the System Tray.
- **Zero-Lag Audio Sync:** Uses WatchPulse's built-in loopback HLS relay, clock-preserved capture, and sample-locked AAC finalization so recordings and trimmed clips stay tightly synced.
- **Power-Failure Safe Pipeline:** Captures into crash-proof `.ts` staging files named cleanly in local time (`DD-MM-YY (HH-MM).mp4`) and losslessly converts completed streams into fast-seeking `.mp4` files (automatically recovering interrupted `.ts` captures after unexpected shutdowns).
- **Per-Model Quality Overrides & Guardrails:** Toggle Auto-DVR per model or across entire playlists, override recording quality caps per model (`Global Default` / `Source` / `1080p` / `720p` / `480p`), watch live `MB/min` write burn-rates and `.ts → .mp4` remux progress bars, and enforce disk safety floors and Vault GB caps.
- **5-Tier Automatic Viewer Spikes & Faint Audience Trend Wave:** Automatically bookmarks notable moments across 5 color-coded spike tiers (**Surge**, **Breakout**, **Mega Viral**, **Session Peak**, **Fast Dropoff**) and renders a faint YouTube-style audience wave directly above your playback scrub bar with hover timestamp & viewer readouts.

### 2. Hands-Free Smart Auto-Snapshots & Pin Protection
- **Periodic Live Snapshots:** Automatically captures clean `16:9` snapshots whenever models on your list go Public Live—skipping initial connecting/intro frames and running at your chosen interval (`10m`–`120m`).
- **Auto-Updated Card Avatars & Pin Lock:** Promotes fresh live snapshots as model cover cards across your catalogue, or lock your favorite image permanently with 1-click **Primary Thumbnail Pinning**.
- **Protected Favorites:** **Pinned** and **Starred** snapshots are automatically excluded from rolling retention caps so your best shots are never rotated out.

### 3. Your Own Model-Wise Media Catalogue & Unified Local Vault
- **Model-First Media Directory:** Every model you track gets her own clean 4-column liquid-glass Vault card showing her hero thumbnail, 20-tile hover storyboard scrub preview, total storage used, `Rec · Clips · Snaps` counts, and pulsing `● REC` status—plus an optional **In Recycling Bin** filter to inspect trashed models' media before permanent purge.
- **Dedicated Per-Model Workspace:** Click any model to open her personal media library organized into four clean tabs:
  - **Recordings:** Full DVR captures with live finalization status, renaming, and scene chapter lists.
  - **Clips:** Highlight exports trimmed cleanly from your recordings.
  - **Snapshots:** High-res auto-captured and manual shots with an origin-zoom arrow-key Lightbox viewer and camera shutter flash cues.
  - **External VOD:** Link local PC video files, online video URLs, or `mega.nz` embeds (with `Mega Embed Only` / `Local File Only` / `Web Only` filters) directly inside WatchPulse's built-in player—or download online VODs in the background with live progress bars.
- **Unified Stream-Safe Player HUD & Interactive Video PiP:** Watch Stage streams, Vault videos, and External VODs (inline or fullscreen) on one unified frosted Glass HUD with `Space` play/pause, `←/→` `±5s`, `↑/↓` `±5%` volume, Fit Contain/Cover toggle, and instant **Snap**. Pop out any Vault video or VOD into an **interactive floating Video PiP** complete with a timeline scrubber, chapter dots, `±10s` skip, playback speed (`1x–2x`), and seamless position sync back on close.
- **Smooth Dual-Handle Clip Trimmer & Color-Coded Ranged Chapters:** Add `Start → End` Video Chapters (starting Pink by default, with custom color recoloring on Edit to stay distinct from spike colors), preview translucent range span bands and **20-tile hover storyboards**, and export highlight clips using **Instant Copy** (lossless, near-zero CPU) or optional exact re-encoding.
- **Batch Cleanup, Purge Queue & Cloud Backup Tracking:** Slide-up floating Batch bar for multi-item *Star / Unstar* or *Delete Unstarred*, **Backed Up** tracking, portable `.chapters.json` datafile export/linking, and **4-tier Smart Auto-Prune** + **Vault Hygiene Sweep**.

### 4. Multi-Cam Watch Wall, Live Monitor & Background Stage
- **Real-Time Live Status & Live Room `#Tags`:** Direct integration with Chaturbate's native roomlist API plus automated direct verification—automatically syncing live Chaturbate room `#tags` alongside your manual tags for instant `#tag` filtering.
- **Compact 3-Zone Live Sidebar:** Toggle between `Live | All`, cycle sort order (`Viewers` / `30d Hours` / `A–Z`), monitor active captures in the pinned **Recording Now** drawer, and hover any row for quick **Pin to Wall**, **Audio PiP**, or **Case File** actions.
- **24-Stream Multi-Cam Watch Wall:** Monitor up to 24 active streams simultaneously with hardware-safe decoder protections, **Auto-Drop Offline** (automatically clearing finished rooms), instant **Vault Snapshot**, and unmuted **Picture-in-Picture (PiP)** tile buttons.
- **Stream-Safe Background Stage Audio (`Keep in Bg`):** Isolated media rendering keeps live Stage streams playing smoothly without interruption across background polls or view switches, with **Back / Next** cycling and live resolution/bitrate stats.

### 5. Analytical Model Case Files, Plateau-Safe Ranking & Safety Controls
- **Home Catalogue & Plateau-Safe Ranking (`Rank` & `Playlist Rank`):** Visual `16:9` liquid-glass directory with FLIP grid reflow, `#Tag` search picker, quick `Live`, `Usual`, `Due`, and `DVR` filters, **Playlist Rank**, and full-library **Global Rank (`#1..#N`)** featuring a `3h/day` (`90h/30d`) fairness cap, newcomer velocity normalization, Sustained High-Hold plateau protection, and exact **`▲ +N` / `▼ -N`** climb/drop movement badges.
- **Two-Column Model Case File:** Inspect added date, live & DVR audience reach, 7d/30d momentum, playlist audience median ratio, best crowd window, spike conversion rate (`/hr`), 7×24 activity heatmaps, behavioral archetypes, strike history, and Vault storage footprint—backed by a 4-source schedule engine (*Chaturfier*, *WebCamStats*, *Statbate*, and opportunistic *CBExplorer*).
- **Schedule Matrix with Auto-DVR Highlights:** Highlights hour slots containing Auto-DVR active models with crisp rose-red borders, Auto-DVR counts in tooltips, and DVR badges in the slot inspector.
- **5-Second Blood-Red Hold-to-Delete Safeguard:** Prevents accidental model deletion across Case File, Visual Board, Data Grid, and Triage using a strict left-click 5-second liquid-fill button (`#7F1D1D → #DC2626`) that drains smoothly if released early or dragged away, routing cleanly to the 45-day Recycling Bin.

---

## 🎨 5-Palette Design System, Dynamic Wallpapers & Fluid Motion

WatchPulse v5.1.1 pairs studio-grade media archiving with a flagship palette-driven liquid-glass engine:

- **5 Curated 6-Stop Color Palettes (Dark & Light Modes):** Choose from **Smoky Lavender**, **Warm Mocha**, **Forest & Olive**, **Midnight Slate**, or **Burgundy Rose** in **Settings → General**. Every surface, frosted card, active pill, button, border, and scrollbar dynamically harmonizes with your active palette.
- **4 Distinct GPU-Composited Dynamic Wallpapers Per Palette:**
  - **Liquid Nebula Blooms** *(deep jewel drift)*
  - **Silk Horizon Dunes** *(warm sunlit layered horizon waves)*
  - **Prism Light Curtains** *(cool crystalline diagonal beams)*
  - **Celestial Orbit & Bokeh Dust** *(hairline concentric rings & drifting glints)*
- **720ms Circular Radial Theme Reveal & Reduced Glass Haze:** Switching Dark/Light mode or palettes radiates a smooth 720ms circular clip-path ripple directly from the clicked toggle, while dialed-back frosted glass matteness lets the dynamic wallpapers shine vibrantly behind crisp, high-contrast typography.
- **Continuous Motion Choreography:** GPU-accelerated spring **Tab Pill Glide** across all segmented controls, bidirectional view & Case File tab cross-transitions, FLIP card reflow, directional Triage card dismiss, Settings cogwheel origin-morph, interactive **Spotlight Guided Tour**, and automatic Tray/reduced-motion/GPU-degraded safety fallbacks.

---

## ⌨️ Vault Player & Modal Shortcuts

| Context | Shortcut | Action |
| :--- | :--- | :--- |
| **Vault / VOD / Stage Player** | `Space` | Play / Pause video |
| **Vault / VOD Player** | `←` / `→` | Seek `-5s` / `+5s` |
| **Vault / VOD Player** | `↑` / `↓` | Volume `+5%` / `-5%` |
| **Snapshot Lightbox** | `←` / `→` | Previous / Next snapshot |
| **Vault Player / Modals** | `Esc` | Close active player or modal |
| **Kanban Board** | `Ctrl + F` or `/` | Quick search models |
| **Triage Deck** | `K` / `Enter` | Keep / confirm model in deck |

---

## 🏷️ Versioning Standard (`vX.Y.Z`)

WatchPulse follows a clear three-part versioning format:

- **`X` (Major Update):** Increments for major architecture, feature, or design milestones (`v5.0.1`).
- **`Y` (Minor Public Update):** Starts at `0` right after a Major Update and increments with each minor public release (`v5.1.1`, `v5.2.1`, ...).
- **`Z` (Developer Version):** Starts at `1` (`Z = 1` is the base developer version shared with each public release; internal pre-public candidates use `-c`, `-b`, `-a` before promoting to the next `vX.Y.1` public release).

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

# 2. Run unit tests & automated stability/optimization score benchmark
node scripts/run-tests.mjs

# 3. Start development server with hot-reload
npm run dev

# 4. Build Windows installer and portable .exe
npm run dist
```

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for full details.
