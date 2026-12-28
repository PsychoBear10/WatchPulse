# WatchPulse ⚡

**Your private Windows desktop studio for Chaturbate—built to watch, record, forecast, unlock geo-blocked rooms, and archive your favourite models in one place.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/badge/Release-v5.2.1-brightgreen.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/PsychoBear10/WatchPulse/releases/latest)

---

**Why juggle twenty browser tabs—or lose access to your favourite models behind geo-blocks and Chaturbate rate-limiters?**

With **WatchPulse**, you build your own private watchlist right on your PC—no accounts, no cloud, no messy folders. Just launch, add the models you follow, and let WatchPulse handle the rest.

![WatchPulse Home — Private Model Catalogue & Global Rankings](docs/screenshots/home.jpg)

---

## ✨ What You Get with WatchPulse

- **Access Geo-Blocked Models Effortlessly (Built-In Proxy Engine):** Watch and record region-blocked performers right inside WatchPulse using an isolated **16-slot multi-region userspace proxy engine** (built-in Psiphon + 81 community VPN feeds)—strictly for opted-in models while keeping non-geo models and the rest of your PC 100% on your direct connection.
- **Built to Beat Chaturbate Rate-Limiters & Cloudflare 403s:** When Chaturbate pushes strict rate-limits (`429`/`503`) or Cloudflare 403 challenges, WatchPulse's **Three-Layer Proxy & Cookie Failsafe** paces requests smoothly, protects live Grid/Wall rooms across poll hiccups, and rescues metadata & streams automatically through verified tunnels—without slowing down direct streams or Auto-DVR.
- **Ditch the tab chaos:** See everyone who is live in one place, compare rooms on a smooth **24-cam Multi-Stream Watch Wall** (capped cleanly for lag-free viewing), or focus on a single show in **Stage Mode**.
- **Auto-DVR — never miss a single moment:** Even when multiple favourites go live at the same time (or while WatchPulse sits minimized in your tray), Auto-DVR quietly records full Audio + Video streams into `.mp4` files—with **timed DVR pauses (`15m`–`8h`)**, **30s reconnect stitching**, and crash-safe resume if you quit mid-recording.
- **Recordings saved locally, organised model-wise:** Every performer gets her own private **Local Vault** separating full **Recordings**, trimmed **Clips**, **Snapshots**, and **External VODs** (including `mega.nz` links), plus configurable **Protected Recording Quotas** so your newest unstarred shows stay safe from auto-purge.
- **Forecast a model's schedule and prepare in advance:** Smart **7×24 heatmaps**, a global **Peak Hours Schedule Matrix**, **5-source schedule verification** (including CBHours), and live **"Usually" / "Expected"** badges tell you who is about to come online before you even open a room.
- **Analytics that help you engage better:** Track 30-day hours, 7d vs 30d momentum, consistency scores, crowd sizes, and live viewer spikes—plus fair **Global & Playlist Rankings** with climb/drop movement badges.
- **PiP has you covered while you work:** Pop any live stream, recording, or VOD into an **interactive Picture-in-Picture** window and keep your favourite model right beside you while you get things done.
- **Scroll your Vault with the moans of your favourite models in your ears:** Keep Stage Mode playing smoothly in the background (`Keep in Bg`) while browsing your recordings, snapshots, and Case Files.
- **Make clips instantly, without losing quality:** Spot peak moments on the subtle **audience trend wave** above the scrub bar, mark color-coded chapters, and export **Instant Copy** highlight clips in seconds—relive only the golden moments of the stream.
- **Auto-snapshots take candid pictures periodically:** Hands-free live snapshots capture clean moments throughout a broadcast, refresh card covers automatically, and let you pin your all-time favourite shots forever.
- **Everything about a model in a single Case File:** Live status, broadcast schedule, viewer trends, performance strikes, notes, tags, proxy route switcher, and her entire Vault summary—all in one clean place.
- **Built to look effortless:** Liquid-glass panels, **5 curated color palettes** across Dark & Light modes, **4 GPU-animated dynamic wallpapers**, smooth **720ms circular radial theme reveals**, and a deliberate **5-second hold-to-delete** safeguard so nothing is ever lost to a stray click.

> 🔒 **100% Local & Private:** WatchPulse does **not** ship, host, or stream any pre-built model lists or media. You build your own private catalogue strictly on your own computer.

---

## 📸 Inside WatchPulse

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/watch-wall.jpg" alt="WatchPulse Multi-Cam Watch Wall" />
      <br />
      <strong>Multi-Cam Watch Wall</strong> — Watch multiple live rooms side-by-side with <em>Auto-Drop Offline</em>, instant Snap, and unmuted PiP.
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/stage-mode.jpg" alt="WatchPulse Stage Mode with Auto-DVR and Keep in Background" />
      <br />
      <strong>Stage Mode</strong> — Full-focus stream with live DVR timer, manual <em>Mark</em> chapters, Snap, PiP, and <em>Keep in Bg</em> audio.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/case-file-insights.jpg" alt="WatchPulse Model Case File KPIs and Insights" />
      <br />
      <strong>Model Case File (Analytics & Insights)</strong> — Live status, 7d vs 30d momentum, audience median draw, and Global/Playlist Ranks.
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/case-file-heatmap.jpg" alt="WatchPulse Model Case File 7x24 Schedule Heatmap and 5-Source Verification" />
      <br />
      <strong>Case File (7×24 Heatmap & Vault Summary)</strong> — Forecast usual broadcast windows, verify 5 schedule sources, and manage Vault & Auto-DVR.
    </td>
  </tr>
</table>

---

## ⚡ Get Started in 3 Steps

1. **Download the latest release (`v5.2.1`)** from **[Releases](https://github.com/PsychoBear10/WatchPulse/releases/latest)**:
   - **`WatchPulse-5.2.1-Setup.exe`** — Standard Windows installer *(recommended for seamless in-place updates)*.
   - **`WatchPulse-5.2.1-Portable.exe`** — Portable build *(just double-click and run, zero install)*.
2. **Take the quick interactive tour** (or skip straight past it on first launch).
3. **Paste your Chaturbate usernames or links**—WatchPulse checks handles automatically so your library starts clean.

---

## 🛠️ Building from Source *(Developers)*

Requires **Node.js (v20+)**, **npm**, and **FFmpeg**.

```bash
npm install
node scripts/run-tests.mjs
npm run dev
npm run dist
```

---

## 📄 License

WatchPulse is open source under the **MIT License** — see the [LICENSE](LICENSE) file for details.
