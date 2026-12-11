# 🎬 Nira.tv - Netflix & Hotstar Style LAN Video Streaming Platform

Nira.tv is a self-hosted, cinematic video streaming server and web application built with Python (Flask) and modern HTML5/CSS3/JavaScript. It turns any folder of video files into a personal Netflix-style streaming website accessible on your Local Area Network (LAN).

---

## 🌟 New & Core Features

### 1. 📺 YouTube-Grade Video Player & Universal Format Support
- **Universal Format Engine**:
  - Automatically plays **MKV, MP4, AVI, WebM, MOV, TS, HEVC (H.265 10-bit), AC3, E-AC3 (DD+ 5.1), and DTS** without errors.
  - Automatic FFmpeg hardware/CPU real-time transcoding fallback when a browser encounters an unsupported bitstream.
- **YouTube Experience & Gestures**:
  - **YouTube Ambient Lighting Mode**: Dynamic atmospheric backlight that reflects video colors in real time.
  - **Theater Mode (`T`)**: Wide-screen cinema view that keeps title and episode lists visible below.
  - **Miniplayer / Picture-in-Picture (`I`)**: Pop out video while navigating other windows.
  - **YouTube Double-Click Gestures**:
    - Double-click left: Rewind 10s with animated curved ripple (`« 10 seconds`).
    - Double-click right: Forward 10s with animated curved ripple (`10 seconds »`).
    - Single-click center: Play/Pause with expanding ripple.
  - **Full YouTube Keyboard Shortcuts**:
    - `Space` or `K`: Play / Pause
    - `J` / `L`: Seek -10s / +10s
    - `←` / `→`: Seek -5s / +5s
    - `↑` / `↓`: Volume +5% / -5%
    - `M`: Mute / Unmute
    - `F`: Fullscreen
    - `T`: Theater Mode
    - `I`: Miniplayer / PiP
    - `C`: Toggle Subtitles / Captions
    - `<` / `>`: Playback speed (0.25x to 2x)
    - `0` to `9`: Seek to 0% to 90%
    - `?`: Show Keyboard Shortcuts Cheat Sheet

### 2. 🟠 Open Source VLC Media Player Integration
- **1-Click Desktop VLC Launch**: Click "Open in VLC" on this PC to launch native desktop VLC (`C:\Program Files\VideoLAN\VLC\vlc.exe`).
- **1-Click VLC Playlist Download (`.m3u`)**: Download an `.m3u` playlist that opens instantly in VLC on any phone, tablet, Mac, PC, or Smart TV.
- **Direct VLC Stream URL**: One-click copy for `VLC -> Media -> Open Network Stream`.

### 3. ⚙️ Admin Dashboard (`/admin`)
- **Rename Movies & Series**: Easily clean downloaded filenames, edit display titles, and release years.
- **Make Seasons & Organize Shows**:
  - Group standalone movies into franchise collections with custom seasons.
  - Move episodes between seasons (Season 1 ⇄ Season 2).
  - Re-order and re-number episodes (e.g. S01E01).
  - Detach episodes back to standalone movies.
- **Custom Synopses & Site Descriptions**:
  - Add or edit descriptions for any movie or TV series.
  - Customize Site Title, Tagline, and Hero Banner announcement.
  - Pin titles to the featured **Hero Spotlight Carousel**.
  - Admin Security PIN to protect dashboard settings on your LAN.

### 4. 📁 Media File System & Easy Movie Saver
- **Drag-and-Drop Movie Uploader**: Upload movies directly through the browser with chunked streaming supporting multi-gigabyte files (1GB - 10GB+), subtitles, and poster images.
- **Interactive File Explorer**: Create folders, rename, move, and delete files inside your media storage.
- **Save from Web URL**: Enter a direct video download link and download directly into your storage folder in the background.
- **Auto-Organizer**: One-click automatic creation of clean `<Movie Title> (<Year>)` folders for loose video files.

---

## 🚀 Quick Start

### 1. Configure Your Media Folder
Open [`folder.txt`](folder.txt) and paste the path to your video folder:
```text
F:\Storage 1\Movies
```

### 2. Start the Server
Run the Windows launcher:
```cmd
run_nira.bat
```
Or start via terminal:
```bash
python server.py
```

### 3. Access from Any Device on Your Wi-Fi!
- **Streaming Site**: [http://localhost](http://localhost) (or port configured in `port.txt`)
- **Admin Dashboard**: [http://localhost/admin](http://localhost/admin)
- **On Phones, TVs & Laptops**: Enter the LAN URL shown in the server banner:
  ```
  http://<YOUR_LAN_IP>
  ```
