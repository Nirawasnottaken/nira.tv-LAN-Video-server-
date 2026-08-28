# 🎬 Nira.tv - Netflix & Hotstar Style LAN Video Streaming Platform

Nira.tv is a self-hosted, cinematic video streaming server and web application built with Python (Flask) and modern HTML5/CSS3/JavaScript. It turns any folder of video files into a personal Netflix-style streaming website accessible on your Local Area Network (LAN).

---

## 🌟 Features

- **Cinematic Netflix / Hotstar Interface**:
  - Hero Billboard with featured video, backdrop, tags (4K, HD, 5.1 Surround, Year), and synopsis.
  - Smooth horizontal carousels (Trending, Continue Watching, Categories / Folders, Series).
  - Netflix-style card hover zoom animations with quick play, watchlist, and info actions.
- **Custom In-Browser Video Player**:
  - Fullscreen overlay with auto-hiding controls on mouse idle.
  - Interactive seekbar with hover timecode preview and buffer indicators.
  - $\pm$10s skip buttons, volume slider with mute toggle.
  - Playback speed control (0.5x, 0.75x, 1x, 1.25x, 1.5x, 2x).
  - Subtitle track toggle (automatic SRT to WebVTT conversion).
  - Picture-in-Picture (PiP) and Fullscreen modes.
  - Resume playback tracker (automatically remembers your exact position).
- **High-Performance LAN Streaming**:
  - Implements **HTTP 206 Partial Content (Byte-Range requests)** for instant seeking and low latency.
  - Automatically detects your local Wi-Fi / Ethernet LAN IP.
- **Folder Configuration (`folder.txt`)**:
  - Simply paste your media folder path in `folder.txt` (e.g., `D:\Movies` or `C:\Users\...\Videos`).
  - Automatic title cleaning, season/episode detection (`S01E02`), and folder categorization.
- **Dynamic Poster Generator**:
  - Generates stylish SVG movie posters with resolution badges and gradients if no image cover is present.

---

## 🚀 Quick Start

### 1. Configure Your Media Folder
Open [`folder.txt`](folder.txt) and paste the path to your video folder:
```text
D:\Movies
```
*(Or keep `./media` to test with the pre-loaded sample videos).*

### 2. Start the Server
Run the Windows launcher:
```cmd
run_nira.bat
```
Or start via terminal:
```bash
python server.py
```

### 3. Stream from Any Device on Your Wi-Fi!

- **On This PC**: Open [http://localhost:5000](http://localhost:5000)
- **On Smart TVs, FireStick, iPhone, Android, or other Laptops**:
  - Ensure the device is connected to the same Wi-Fi.
  - Open the browser on your TV or phone and enter the LAN URL displayed in the server terminal:
    ```
    http://<YOUR_LAN_IP>:5000
    ```
    *(e.g., `http://192.168.1.15:5000`)*

---

## ⌨️ Player Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Space` or `K` | Play / Pause |
| `F` | Toggle Fullscreen |
| `M` | Mute / Unmute |
| `←` / `→` | Skip -10s / +10s |
| `↑` / `↓` | Increase / Decrease Volume |
| `C` | Toggle Subtitles |
| `Esc` | Exit Player / Fullscreen |

---

## 📁 Project Structure

```
nira.tv/
├── folder.txt            # Your media folder configuration
├── server.py             # Python streaming server & LAN broadcaster
├── media_scanner.py      # Folder indexer, title parser, subtitle converter
├── run_nira.bat          # 1-click Windows launcher
├── sample_media_gen.py   # Test media generator
├── requirements.txt      # Python dependencies
├── static/
│   ├── css/style.css     # Netflix/Hotstar dark theme styling
│   └── js/
│       ├── app.js        # Catalog UI, search, filtering, modals
│       └── player.js     # Custom Netflix video player engine
└── templates/
    └── index.html        # Single-page streaming web app
```
