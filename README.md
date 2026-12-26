# WatchPulse ⚡

**A private, standalone Windows desktop studio for Chaturbate viewers and cam archivists.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v5.1.1-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

---

## 👋 Welcome to WatchPulse

If you follow dozens (or hundreds) of Chaturbate performers, keeping track of who is live, when they usually broadcast, which streams you want recorded, and where your saved clips and snapshots live quickly turns into chaos across browser tabs and messy folders.

**WatchPulse brings everything together into one calm, private, desktop app on your PC.**

You add the performers you follow—and build your own private, model-wise library from scratch. WatchPulse keeps an eye on live rooms, records shows automatically in the background, captures fresh snapshots, reveals real broadcast schedules and viewer trends, and gives every performer her own organized media vault.

> 🔒 **100% Local & Built by You:** WatchPulse does **not** include, host, or stream any pre-built model lists or media. Everything—your watchlist, recordings, snapshots, chapters, and analytics—stays strictly on your own computer. No accounts, no logins, no cloud lock-in.

---

## ✨ What It Feels Like to Use

### 🏠 Your Personal Catalogue at a Glance
Open WatchPulse to a clean visual gallery of the performers you follow. See who is live right now, who is usually online at this hour, who is actively recording, and how every performer ranks across your library—complete with live climb/drop movement indicators, hover video previews, and instant `#tag` filtering.

### 🎥 Hands-Free Background Recording (Auto-DVR)
Pick the performers or playlists you never want to miss and let WatchPulse handle the rest. Even when the app is minimized to your System Tray or your live grid is muted, WatchPulse quietly records full Audio + Video streams in the background into clean, fast-seeking `.mp4` files—with automatic recovery if your PC ever loses power mid-stream.

### 📸 Fresh Snapshots Without Lifting a Finger
Whenever your tracked performers go public live, WatchPulse waits past intro screens and periodically saves crisp snapshots straight to their profile. Favorite shots stay protected and automatically become their cover card—or you can pin any image permanently with one click.

### 🎞️ A Dedicated Media Studio for Every Performer
Click into any model's **Local Vault** and everything belonging to her is neatly separated into **Recordings**, **Clips**, **Snapshots**, and **External VODs** (including local PC files and `mega.nz` links):
- Watch with a clean frosted player or pop out an **interactive floating Video PiP** window with its own timeline scrubber.
- Spot exciting moments instantly using the subtle **audience trend wave** and auto-bookmarked viewer spikes above the scrub bar.
- Mark color-coded chapters and trim highlight clips in seconds with **lossless Instant Copy** (near-zero CPU).

### 🔴 24-Cam Multi-Stream Watch Wall & Stage Mode
Swap browser tab overload for a calm **Watch Wall** displaying up to 24 live cams side-by-side—automatically dropping rooms when streams end, snapping screenshots in one click, or popping any tile into audio PiP. Want to focus on one show? Switch to **Stage Mode** and keep it playing smoothly in the background while you browse the rest of the app.

### 📊 Smart Analytics & Schedule Intelligence
Click any performer to open her **Case File**—turning your local history and multi-source schedule checks into clear, practical answers:
- **When does she actually stream?** Explore 7×24 heatmaps, consistency percentages, and a global **Peak Hours Schedule Matrix** so you know who is expected online right now.
- **How is her stream trending?** See 30-day hours, 7-day vs. 30-day momentum, average & peak crowd sizes, how she compares against others in the same playlist, and when her room hits peak viewer spikes.
- **Are your playlists staying healthy?** Track custom `+ / -` performance strikes, spot inactive performers automatically, and protect every model with a deliberate **5-second hold-to-delete** safeguard into a 45-day Recycling Bin.

### 🎨 Designed to Look & Feel Alive
Wrapped in translucent liquid glass with **5 curated color palettes** (across Dark & Light modes), **4 smooth GPU-animated dynamic wallpapers**, a **720ms circular radial reveal** when switching themes, and fluid card motion throughout.

---

## ⚡ Get Started in 3 Steps

1. **Download WatchPulse** from the **[Latest Release](https://github.com/PsychoBear10/WatchPulse/releases/latest)**:
   - **`WatchPulse-5.1.1-Setup.exe`** — Standard Windows installer *(recommended for automatic in-place updates)*.
   - **`WatchPulse-5.1.1-Portable.exe`** — Standalone portable app *(zero installation required)*.
2. **Follow (or skip) the Quick Tour:** On first launch, an interactive spotlight tour guides you straight through the workspace using your own playlists.
3. **Add Your Performers:** Paste Chaturbate links, CSV files, or comma-separated usernames (`user1, user2, user3`)—WatchPulse verifies handles automatically so you start with a clean list.

---

## 🛠️ Building from Source *(For Developers)*

Requires **Node.js (v20+)**, **npm**, and **FFmpeg** *(for DVR & clip trimming)*.

```bash
npm install
node scripts/run-tests.mjs
npm run dev
npm run dist
```

---

## 📄 License

WatchPulse is open source under the **MIT License** — see the [LICENSE](LICENSE) file for details.
