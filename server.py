import os
import sys
import re
import uuid
import socket
import mimetypes
import logging
from pathlib import Path

# Reconfigure stdout/stderr for Unicode safety on Windows to prevent '--- Logging error ---'
if sys.platform == 'win32':
    try:
        if hasattr(sys.stdout, 'reconfigure'):
            sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        if hasattr(sys.stderr, 'reconfigure'):
            sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

from flask import Flask, request, Response, jsonify, send_file, render_template, abort, redirect
from flask_cors import CORS
from media_scanner import MediaLibrary, srt_to_vtt, generate_svg_poster, extract_video_thumbnail, format_file_size

# Configure clean logging - mute noisy Werkzeug HTTP chunk & request logging
os.environ["OPENCV_LOG_LEVEL"] = "OFF"
os.environ["OPENCV_FFMPEG_LOGLEVEL"] = "-8"

logging.basicConfig(level=logging.WARNING, format='%(asctime)s [%(levelname)s] %(message)s')
logger = logging.getLogger("NiraServer")
logger.setLevel(logging.INFO)

# Suppress Werkzeug request access logs (such as 206 streaming chunks flooding the terminal)
logging.getLogger('werkzeug').setLevel(logging.ERROR)

import json
import threading
import subprocess
import shutil
import glob
import re
import hashlib
import tempfile
import metadata_manager
from media_scanner import SuppressStderr, NIRA_TEMP_ROOT

def find_ffmpeg():
    """Locates the FFmpeg binary on the system (PATH, imageio_ffmpeg, WinGet, or local directories)."""
    p = shutil.which("ffmpeg")
    if p and os.path.exists(p):
        return p
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    candidates = [
        r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
        r"C:\ffmpeg\bin\ffmpeg.exe",
        os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe"),
        os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-*\bin\ffmpeg.exe"),
    ]
    for pat in candidates:
        matches = glob.glob(pat)
        if matches and os.path.exists(matches[0]):
            return matches[0]
    return None

def find_vlc():
    """Locates the VLC player binary on the system."""
    p = shutil.which("vlc")
    if p and os.path.exists(p):
        return p
    candidates = [
        r"C:\Program Files\VideoLAN\VLC\vlc.exe",
        r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
        os.path.expanduser(r"~\AppData\Local\Programs\VideoLAN\VLC\vlc.exe"),
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None

def find_ffprobe():
    """Locates the FFprobe binary on the system."""
    p = shutil.which("ffprobe")
    if p and os.path.exists(p):
        return p
    ffmpeg = find_ffmpeg()
    if ffmpeg:
        probe = os.path.join(os.path.dirname(ffmpeg), "ffprobe.exe")
        if os.path.exists(probe):
            return probe
    return None

_tracks_cache = {}

def probe_media_streams(filepath):
    """Probes media file for video codec, audio tracks, and embedded subtitle tracks."""
    if filepath in _tracks_cache:
        return _tracks_cache[filepath]

    if not os.path.exists(filepath):
        return {'audio_tracks': [{'index': 0, 'label': 'Default Audio Track (Stereo/5.1)', 'lang': 'und', 'channels': 'Stereo/5.1'}], 'subtitle_tracks': [], 'video': {'codec': 'unknown'}}

    ffprobe = find_ffprobe()
    ffmpeg = find_ffmpeg()

    # 1. Try ffprobe first if available
    if ffprobe:
        try:
            cmd = [
                ffprobe,
                "-v", "quiet",
                "-print_format", "json",
                "-show_streams",
                filepath
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=6)
            data = json.loads(res.stdout)
            streams = data.get('streams', [])

            audio_tracks = []
            subtitle_tracks = []
            video_info = {'codec': 'unknown'}
            audio_idx = 0
            sub_idx = 0

            for s in streams:
                codec_type = s.get('codec_type')
                tags = s.get('tags', {}) or {}
                lang = tags.get('language') or tags.get('LANG') or 'und'
                title = tags.get('title') or tags.get('handler_name') or ''

                if codec_type == 'video':
                    video_info['codec'] = s.get('codec_name', '').lower()
                    video_info['width'] = s.get('width')
                    video_info['height'] = s.get('height')
                elif codec_type == 'audio':
                    channels = s.get('channels', 2)
                    ch_layout = s.get('channel_layout') or ('5.1 Surround' if channels == 6 else ('7.1 Surround' if channels == 8 else 'Stereo'))
                    codec = s.get('codec_name', 'aac').upper()
                    lang_display = lang.upper() if lang != 'und' else 'Standard'
                    label = f"{title}" if title else f"Track {audio_idx+1}: {lang_display} ({ch_layout} • {codec})"
                    audio_tracks.append({
                        'index': audio_idx,
                        'stream_index': s.get('index'),
                        'label': label,
                        'lang': lang,
                        'channels': ch_layout,
                        'codec': codec
                    })
                    audio_idx += 1
                elif codec_type == 'subtitle':
                    codec = s.get('codec_name', 'sub').upper()
                    lang_display = lang.upper() if lang != 'und' else 'English'
                    label = f"{title}" if title else f"Subtitle {sub_idx+1}: {lang_display} [{codec}]"
                    subtitle_tracks.append({
                        'index': sub_idx,
                        'stream_index': s.get('index'),
                        'label': label,
                        'lang': lang,
                        'codec': codec
                    })
                    sub_idx += 1

            if not audio_tracks:
                audio_tracks.append({'index': 0, 'label': 'Default Audio Track (Stereo / 5.1)', 'lang': 'und', 'channels': '5.1 / Stereo'})

            result = {'audio_tracks': audio_tracks, 'subtitle_tracks': subtitle_tracks, 'video': video_info, 'duration': duration}
            _tracks_cache[filepath] = result
            return result
        except Exception:
            pass

    # 2. Universal fallback: Parse directly from ffmpeg -i
    if ffmpeg:
        try:
            cmd = [ffmpeg, "-i", filepath]
            res = subprocess.run(cmd, capture_output=True, text=True, errors='replace', timeout=6)
            lines = res.stderr.split('\n')
            audio_tracks = []
            subtitle_tracks = []
            video_info = {'codec': 'unknown'}
            cur_stream = None
            duration = None

            for line in lines:
                if 'Duration:' in line:
                    m_dur = re.search(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)', line)
                    if m_dur:
                        duration = int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))

                m_v = re.search(r'Stream #0:(\d+)(?:\(([a-zA-Z0-9]+)\))?.*?Video:\s*([a-zA-Z0-9_\-]+)', line)
                if m_v:
                    video_info['codec'] = m_v.group(3).lower()
                    cur_stream = None
                    continue

                m_a = re.search(r'Stream #0:(\d+)(?:\(([a-zA-Z0-9]+)\))?.*?Audio:\s*([a-zA-Z0-9_\-]+)(?:,\s*(\d+\s*Hz))?(?:,\s*([a-zA-Z0-9_\.\s\(\)]+?))?(?:,|$)', line)
                if m_a:
                    stream_idx = int(m_a.group(1))
                    lang = m_a.group(2) or 'und'
                    codec = m_a.group(3).upper()
                    ch_raw = m_a.group(5) or 'stereo'
                    ch_layout = '5.1 Surround' if '5.1' in ch_raw else ('7.1 Atmos' if '7.1' in ch_raw else 'Stereo')
                    audio_idx = len(audio_tracks)
                    lang_display = lang.upper() if lang != 'und' else 'Standard'
                    cur_stream = {
                        'index': audio_idx,
                        'stream_index': stream_idx,
                        'label': f"Track {audio_idx+1}: {lang_display} ({ch_layout} • {codec})",
                        'lang': lang,
                        'channels': ch_layout,
                        'codec': codec
                    }
                    audio_tracks.append(cur_stream)
                    continue

                m_s = re.search(r'Stream #0:(\d+)(?:\(([a-zA-Z0-9]+)\))?.*?Subtitle:\s*([a-zA-Z0-9_\-]+)', line)
                if m_s:
                    stream_idx = int(m_s.group(1))
                    lang = m_s.group(2) or 'eng'
                    codec = m_s.group(3).upper()
                    sub_idx = len(subtitle_tracks)
                    lang_display = lang.upper() if lang != 'und' else 'English'
                    cur_stream = {
                        'index': sub_idx,
                        'stream_index': stream_idx,
                        'label': f"Subtitle {sub_idx+1}: {lang_display} [{codec}]",
                        'lang': lang,
                        'codec': codec
                    }
                    subtitle_tracks.append(cur_stream)
                    continue

                if cur_stream and 'title' in line.lower() and ':' in line:
                    t_val = line.split(':', 1)[1].strip()
                    if t_val:
                        cur_stream['label'] = f"{t_val} ({cur_stream.get('lang', '').upper()})"

            if not audio_tracks:
                audio_tracks.append({'index': 0, 'label': 'Default Audio Track (Stereo / 5.1)', 'lang': 'und', 'channels': '5.1 / Stereo'})

            result = {'audio_tracks': audio_tracks, 'subtitle_tracks': subtitle_tracks, 'video': video_info, 'duration': duration}
            _tracks_cache[filepath] = result
            return result
        except Exception as e:
            logger.warning(f"Failed to probe media streams for {filepath}: {e}")

    return {'audio_tracks': [{'index': 0, 'label': 'Default Audio Track', 'lang': 'und', 'channels': 'Stereo'}], 'subtitle_tracks': [], 'video': {'codec': 'unknown'}}

# ================= SUBTITLE CACHING & FAST EXTRACTION ENGINE =================
CACHE_SUBTITLES_DIR = os.path.join(NIRA_TEMP_ROOT, 'subtitles')
os.makedirs(CACHE_SUBTITLES_DIR, exist_ok=True)

_subtitle_locks = {}
_subtitle_meta_lock = threading.Lock()

def get_subtitle_lock(cache_key):
    with _subtitle_meta_lock:
        if cache_key not in _subtitle_locks:
            _subtitle_locks[cache_key] = threading.Lock()
        return _subtitle_locks[cache_key]

def get_or_extract_subtitle(video_path, video_id, track_idx=0):
    """
    Retrieves or extracts an embedded subtitle track as WebVTT.
    Uses disk caching in Windows Temp (%TEMP%/nira_tv/subtitles) to ensure instantaneous serving.
    Optimized with -vn -an for fast demuxing and dynamic timeouts.
    """
    if not video_path or not os.path.exists(video_path):
        return None

    cache_file = os.path.join(CACHE_SUBTITLES_DIR, f"{video_id}_{track_idx}.vtt")

    # 1. Return immediately if already cached
    if os.path.exists(cache_file) and os.path.getsize(cache_file) > 10:
        return cache_file

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        return None

    lock = get_subtitle_lock((video_id, track_idx))
    with lock:
        # Check again in case another thread extracted it while waiting for lock
        if os.path.exists(cache_file) and os.path.getsize(cache_file) > 10:
            return cache_file

        temp_file = cache_file + f".tmp.{os.getpid()}_{threading.get_ident()}"
        file_size_gb = os.path.getsize(video_path) / (1024**3)
        # Allocate proportional timeout: 30s base + 12s per GB (e.g. 35s for 800MB, 135s for 9GB)
        timeout_sec = max(30, min(180, int(25 + file_size_gb * 12)))

        cmd = [
            ffmpeg,
            "-y",
            "-i", video_path,
            "-vn",
            "-an",
            "-map", f"0:s:{track_idx}",
            "-c:s", "webvtt",
            "-f", "webvtt",
            temp_file
        ]

        try:
            res = subprocess.run(cmd, capture_output=True, timeout=timeout_sec)
            if res.returncode == 0 and os.path.exists(temp_file) and os.path.getsize(temp_file) > 10:
                os.replace(temp_file, cache_file)
                logger.info(f"Cached subtitle track {track_idx} for video {video_id} ({os.path.getsize(cache_file):,} bytes)")
                return cache_file
            else:
                # If extraction returned non-zero (e.g. unsupported image/PGS subtitle), cache a placeholder
                if os.path.exists(temp_file):
                    try:
                        os.remove(temp_file)
                    except Exception:
                        pass
                with open(cache_file, 'w', encoding='utf-8') as f:
                    f.write("WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\n[Subtitles unavailable for this track]\n")
                return cache_file
        except subprocess.TimeoutExpired:
            logger.warning(f"Subtitle extraction for track {track_idx} of {video_id} timed out after {timeout_sec}s")
            if os.path.exists(temp_file):
                try:
                    os.remove(temp_file)
                except Exception:
                    pass
            # Cache a placeholder so repeated requests do not keep hammering FFmpeg
            with open(cache_file, 'w', encoding='utf-8') as f:
                f.write("WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\n[Subtitles extraction timed out]\n")
            return cache_file
        except Exception as e:
            logger.warning(f"Error extracting subtitle track {track_idx}: {e}")
            if os.path.exists(temp_file):
                try:
                    os.remove(temp_file)
                except Exception:
                    pass
            return None

app = Flask(__name__, template_folder='templates', static_folder='static')
app.logger.setLevel(logging.WARNING)
CORS(app)

library = MediaLibrary('folder.txt')

# Cache port and interfaces at startup — psutil.net_if_addrs() is slow on Windows
_cached_port = None
_cached_interfaces = None
_cached_lan_ip = None

def _init_network_cache():
    global _cached_port, _cached_interfaces, _cached_lan_ip
    _cached_port = get_server_port()
    _cached_interfaces = get_all_lan_interfaces(_cached_port)
    _cached_lan_ip = get_lan_ip()

def _prewarm_thumbnails():
    """
    Pre-generates all missing video thumbnails in the background
    so the browser can load poster images instantly.
    """
    import time
    time.sleep(1)  # slight delay so server finishes starting
    videos = library.videos[:]
    missing = [v for v in videos if not v.get('has_custom_poster')]
    if not missing:
        return
    logger.info(f"Pre-warming {len(missing)} thumbnail(s) in background...")
    for v in missing:
        try:
            cached = extract_video_thumbnail(v['full_path'], v['id'])
            if cached:
                v['has_custom_poster'] = True
                v['poster_path'] = cached
        except Exception:
            pass
    logger.info("Thumbnail pre-warm complete.")

def _prewarm_subtitles():
    """
    Pre-extracts primary embedded subtitle track 0 in the background
    for videos that don't have external subtitles, ensuring zero-latency playback.
    """
    import time
    time.sleep(3.0)  # Wait for server and thumbnail pre-warm to initiate
    videos = library.videos[:]
    to_prewarm = []
    for v in videos:
        cache_file = os.path.join(CACHE_SUBTITLES_DIR, f"{v['id']}_0.vtt")
        if not os.path.exists(cache_file):
            to_prewarm.append(v)

    if not to_prewarm:
        return

    logger.info(f"Pre-warming embedded subtitles for {len(to_prewarm)} video(s) in background...")
    count = 0
    for v in to_prewarm:
        try:
            # Check if video has embedded subtitle tracks
            tracks = probe_media_streams(v['full_path'])
            if tracks.get('subtitle_tracks'):
                get_or_extract_subtitle(v['full_path'], v['id'], 0)
                count += 1
                time.sleep(0.15)
        except Exception:
            pass
    if count > 0:
        logger.info(f"Subtitle pre-warm complete ({count} subtitle tracks cached).")

def _warmup_tcp(port):
    """
    Makes a self-request to prime the Windows TCP/Firewall stack.
    Eliminates the ~2s first-connection delay on port 80.
    """
    import time, urllib.request
    time.sleep(1.5)
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/api/info", timeout=5)
    except Exception:
        pass

def get_server_port(config_path='port.txt', default_port=5000):
    """
    Retrieves port from command-line args, environment variable, or port.txt.
    """
    for i, arg in enumerate(sys.argv[1:]):
        if arg in ('--port', '-p') and i + 1 < len(sys.argv) - 1:
            try:
                return int(sys.argv[i + 2])
            except ValueError:
                pass
        elif arg.isdigit():
            return int(arg)

    if 'PORT' in os.environ and os.environ['PORT'].isdigit():
        return int(os.environ['PORT'])

    if os.path.exists(config_path):
        try:
            with open(config_path, 'r', encoding='utf-8') as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith('#') and line.isdigit():
                        return int(line)
        except Exception:
            pass

    return default_port

def get_all_lan_interfaces(port=None):
    if port is None:
        port = get_server_port()
    """
    Discovers all valid local network interfaces (Wi-Fi, Ethernet)
    excluding virtual and loopback adapters.
    """
    interfaces = []
    port_suffix = f":{port}" if port != 80 else ""
    try:
        import psutil
        for iface_name, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if addr.family == socket.AF_INET:
                    ip = addr.address
                    if ip.startswith('127.') or ip.startswith('169.254.'):
                        continue
                    if any(k in iface_name.lower() for k in ['vmware', 'vmnet', 'virtualbox', 'vethernet', 'loopback', 'bluetooth']):
                        continue
                    interfaces.append({
                        'name': iface_name,
                        'ip': ip,
                        'url': f"http://{ip}{port_suffix}"
                    })
    except Exception:
        pass

    if not interfaces:
        fallback_ip = get_lan_ip()
        interfaces.append({
            'name': 'Primary Network',
            'ip': fallback_ip,
            'url': f"http://{fallback_ip}{port_suffix}"
        })

    return interfaces

def get_lan_ip():
    """
    Detects the primary LAN IP address (preferring physical LAN/Ethernet/Wi-Fi).
    """
    interfaces = get_all_lan_interfaces()
    if interfaces:
        # Prefer standard 192.168.x.x or 10.x.x.x
        for iface in interfaces:
            if iface['ip'].startswith('192.168.') or iface['ip'].startswith('10.'):
                return iface['ip']
        return interfaces[0]['ip']

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"

def get_mimetype(filepath):
    ext = os.path.splitext(filepath)[1].lower()
    mime_types = {
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
        '.mkv': 'video/x-matroska',
        '.mov': 'video/quicktime',
        '.avi': 'video/x-msvideo',
        '.m4v': 'video/x-m4v',
        '.ts': 'video/mp2t',
        '.ogv': 'video/ogg',
        '.vtt': 'text/vtt',
        '.srt': 'text/plain',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml'
    }
    return mime_types.get(ext, mimetypes.guess_type(filepath)[0] or 'application/octet-stream')

RESERVED_ROOT_PATHS = {
    'admin', 'api', 'static', 'watch', 'favicon.ico', 'robots.txt'
}

def render_watch_view(video, series_info=None, playlist=None, custom_slug=None):
    if not playlist:
        playlist = [video]

    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""

    return render_template(
        'watch.html',
        video=video,
        video_id=video['id'],
        video_json=json.dumps(video),
        series=series_info,
        series_json=json.dumps(series_info) if series_info else 'null',
        playlist=playlist,
        playlist_json=json.dumps(playlist),
        custom_slug=custom_slug,
        server_info={'lan_ip': lan_ip, 'port': port, 'lan_url': f"http://{lan_ip}{port_suffix}"}
    )

def handle_slug_view(slug, ep_param=None):
    slug_clean = slug.strip().lower()
    
    # 1. Search Showcase first (User created Movies & Series)
    showcase_item = metadata_manager.get_showcase_item(slug_clean)
    if showcase_item:
        item_type = showcase_item.get('type', 'movie').lower()
        if item_type == 'movie':
            v_id = showcase_item.get('video_id', '')
            video = library.get_video_by_id(v_id) if v_id else None
            if video:
                v = dict(video)
            else:
                v = {
                    'id': v_id or slug_clean,
                    'title': showcase_item.get('title', slug),
                    'stream_url': f"/api/stream/{v_id}.mp4" if v_id else "",
                    'poster_url': showcase_item.get('poster_url', ''),
                    'quality': '1080p FHD',
                    'audio': '5.1 Surround',
                    'year': showcase_item.get('year', '2026'),
                    'description': showcase_item.get('description', ''),
                    'tags': showcase_item.get('tags', []),
                    'is_series': False
                }
            v['title'] = showcase_item.get('title') or v.get('title', slug)
            v['description'] = showcase_item.get('description', '')
            v['year'] = showcase_item.get('year') or v.get('year', '2026')
            if showcase_item.get('poster_url'):
                v['poster_url'] = showcase_item['poster_url']
            if showcase_item.get('tags'):
                v['tags'] = showcase_item['tags']
            v['is_series'] = False

            return render_watch_view(v, series_info=None, playlist=[v], custom_slug=slug_clean)

        elif item_type == 'series':
            seasons = showcase_item.get('seasons', {})
            playlist = []
            resolved_seasons = {}
            for s_num, eps in sorted(seasons.items(), key=lambda x: int(x[0]) if x[0].isdigit() else 1):
                s_key = str(s_num)
                resolved_seasons[s_key] = []
                for ep in sorted(eps, key=lambda x: int(x.get('episode', 1))):
                    ep_vid = ep.get('video_id')
                    v_obj = library.get_video_by_id(ep_vid) if ep_vid else None
                    ep_num = int(ep.get('episode', 1))
                    ep_entry = dict(ep)
                    ep_entry['id'] = ep_vid or f"{slug_clean}_s{s_key}e{ep_num}"
                    ep_entry['is_series'] = True
                    ep_entry['series_title'] = showcase_item.get('title', slug)
                    ep_entry['season'] = int(s_key) if s_key.isdigit() else 1
                    ep_entry['episode'] = ep_num
                    ep_entry['episode_label'] = f"S{int(s_key):02d}:E{ep_num:02d}"
                    ep_entry['title'] = ep.get('title') or f"Episode {ep_num}"
                    if v_obj:
                        ep_entry['stream_url'] = v_obj['stream_url']
                        ep_entry['poster_url'] = ep.get('poster_url') or v_obj['poster_url']
                        ep_entry['quality'] = v_obj.get('quality', '1080p')
                        ep_entry['audio'] = v_obj.get('audio', '5.1 Surround')
                        ep_entry['size'] = v_obj.get('size', '')
                        ep_entry['full_path'] = v_obj.get('full_path', '')
                    else:
                        ep_entry['stream_url'] = f"/api/stream/{ep_vid}.mp4" if ep_vid else ""
                        ep_entry['poster_url'] = ep.get('poster_url') or showcase_item.get('poster_url', '')
                        ep_entry['quality'] = '1080p'
                        ep_entry['audio'] = '5.1 Surround'
                        ep_entry['size'] = ''
                    ep_entry['watch_url'] = f"/{slug_clean}/{ep_num}"
                    resolved_seasons[s_key].append(ep_entry)
                    playlist.append(ep_entry)

            # Resolve active episode
            target_ep = None
            if ep_param is not None:
                ep_str = str(ep_param).lower().strip()
                for candidate in playlist:
                    if str(candidate['episode']) == ep_str:
                        target_ep = candidate
                        break
                    if candidate['id'] == ep_str:
                        target_ep = candidate
                        break
                    m = re.search(r's?(\d+)?[e_]?(\d+)', ep_str)
                    if m and m.group(2) and str(candidate['episode']) == str(int(m.group(2))):
                        target_ep = candidate
                        break

            if not target_ep and playlist:
                target_ep = playlist[0]

            if not target_ep:
                target_ep = {
                    'id': f"{slug_clean}_ep1",
                    'title': f"{showcase_item.get('title', slug)} - Episode 1",
                    'stream_url': '',
                    'poster_url': showcase_item.get('poster_url', ''),
                    'is_series': True,
                    'series_title': showcase_item.get('title', slug),
                    'season': 1,
                    'episode': 1,
                    'episode_label': "S01:E01",
                    'quality': '1080p',
                    'audio': '5.1 Surround',
                    'year': showcase_item.get('year', '2026'),
                    'description': showcase_item.get('description', '')
                }
                playlist = [target_ep]
                resolved_seasons = {'1': [target_ep]}

            series_info = {
                'id': showcase_item['id'],
                'slug': slug_clean,
                'title': showcase_item.get('title', slug),
                'description': showcase_item.get('description', ''),
                'year': showcase_item.get('year', '2026'),
                'tags': showcase_item.get('tags', []),
                'poster_url': showcase_item.get('poster_url', ''),
                'total_episodes': len(playlist),
                'episodes': playlist,
                'seasons': resolved_seasons
            }
            return render_watch_view(target_ep, series_info=series_info, playlist=playlist, custom_slug=slug_clean)

    # 2. Check scanned library fallback (by video id or slugified title)
    video = library.get_video_by_id(slug_clean)
    if video:
        return page_watch(video['id'])

    for s in library.series_list:
        if s['id'] == slug_clean or metadata_manager.slugify(s['title']) == slug_clean:
            episodes = s.get('episodes', [])
            target = episodes[0] if episodes else None
            if ep_param is not None and episodes:
                ep_str = str(ep_param).lower().strip()
                for e in episodes:
                    if str(e.get('episode', '')) == ep_str or e['id'] == ep_str:
                        target = e
                        break
            if target:
                return page_watch(target['id'])

    for m in library.movies:
        if metadata_manager.slugify(m['title']) == slug_clean:
            return page_watch(m['id'])

    return redirect('/')

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/watch/<video_id>')
def page_watch(video_id):
    video = library.get_video_by_id(video_id)
    if not video:
        # Check if the requested ID matches a series
        for s in library.series_list:
            if s['id'] == video_id and s.get('episodes'):
                video = s['episodes'][0]
                break

    if not video:
        return render_template('index.html')

    # Look up series details if it is a series
    series_info = None
    playlist = []
    if video.get('is_series'):
        s_title = (video.get('series_title') or '').lower()
        for s in library.series_list:
            if (s_title and s['title'].lower() == s_title) or any(e['id'] == video['id'] for e in s.get('episodes', [])):
                series_info = s
                playlist = s.get('episodes', [])
                break

    if not playlist:
        playlist = [video]

    return render_watch_view(video, series_info=series_info, playlist=playlist)

@app.route('/watch')
def page_watch_query():
    video_id = request.args.get('id')
    if video_id:
        return page_watch(video_id)
    return render_template('index.html')

@app.route('/<slug>')
def page_slug(slug):
    if slug.lower() in RESERVED_ROOT_PATHS or slug.startswith('api_'):
        abort(404)
    return handle_slug_view(slug, ep_param=None)

@app.route('/<slug>/<ep>')
def page_slug_ep(slug, ep):
    if slug.lower() in RESERVED_ROOT_PATHS:
        abort(404)
    return handle_slug_view(slug, ep_param=ep)

@app.route('/api/info')
def api_info():
    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""
    interfaces = _cached_interfaces or []
    return jsonify({
        'status': 'online',
        'lan_ip': lan_ip,
        'port': port,
        'local_url': f"http://localhost{port_suffix}",
        'lan_url': f"http://{lan_ip}{port_suffix}",
        'interfaces': interfaces,
        'target_directory': library.root_dir,
        'total_videos': len(library.videos),
        'movies_count': len(library.movies),
        'series_count': len(library.series_list),
        'last_scanned': library.last_scanned
    })

@app.route('/api/library')
def api_library():
    catalog = library.get_catalog()
    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""
    catalog['server_info'] = {
        'lan_ip': lan_ip,
        'port': port,
        'lan_url': f"http://{lan_ip}{port_suffix}",
        'interfaces': _cached_interfaces or []
    }
    return jsonify(catalog)

@app.route('/api/rescan', methods=['POST'])
def api_rescan():
    logger.info("Rescanning media directory...")
    catalog = library.scan()
    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""
    catalog['server_info'] = {
        'lan_ip': lan_ip,
        'port': port,
        'lan_url': f"http://{lan_ip}{port_suffix}"
    }
    return jsonify({'success': True, 'catalog': catalog})

@app.route('/api/set_folder', methods=['POST'])
def api_set_folder():
    data = request.get_json(force=True, silent=True) or {}
    new_folder = data.get('folder', '').strip()
    if not new_folder:
        return jsonify({'success': False, 'error': 'Folder path cannot be empty'}), 400

    try:
        with open('folder.txt', 'w', encoding='utf-8') as f:
            f.write(f"# Path to your media folder\n{new_folder}\n")
        catalog = library.scan()
        return jsonify({'success': True, 'catalog': catalog})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/poster/<video_id>')
def api_poster(video_id):
    video = library.get_video_by_id(video_id)
    if not video:
        # Check if it's a series poster request
        for s in library.series_list:
            if s['id'] == video_id and s.get('episodes'):
                return api_poster(s['episodes'][0]['id'])
        return Response("Not found", status=404)

    # 1. Custom thumbnail found on disk
    if video.get('has_custom_poster') and video.get('poster_path') and os.path.exists(video['poster_path']):
        resp = send_file(video['poster_path'], mimetype=get_mimetype(video['poster_path']))
        resp.headers['Cache-Control'] = 'public, max-age=86400'
        return resp

    # 2. Check if thumbnail was cached to disk (pre-warm thread may have generated it)
    from media_scanner import CACHE_DIR
    cached_jpg = os.path.join(CACHE_DIR, f"{video['id']}.jpg")
    if os.path.exists(cached_jpg) and os.path.getsize(cached_jpg) > 1000:
        video['has_custom_poster'] = True
        video['poster_path'] = cached_jpg
        resp = send_file(cached_jpg, mimetype='image/jpeg')
        resp.headers['Cache-Control'] = 'public, max-age=86400'
        return resp

    # 3. Dynamic modern SVG poster fallback
    svg = generate_svg_poster(
        title=video['title'],
        is_series=video.get('is_series', False),
        quality=video.get('quality', 'HD'),
        year=video.get('year', '2024')
    )
    return Response(svg, mimetype='image/svg+xml')

@app.route('/api/media_tracks/<video_id>')
def api_media_tracks(video_id):
    video = library.get_video_by_id(video_id)
    if not video:
        return jsonify({'success': False, 'error': 'Video not found'}), 404

    path = video['full_path']
    tracks = probe_media_streams(path)
    
    # Merge external subtitles if present
    ext_subs = video.get('subtitles', [])
    combined_subs = []
    for idx, sub in enumerate(ext_subs):
        combined_subs.append({
            'index': f"ext_{idx}",
            'label': f"External ({sub.get('lang', 'English')} - {sub.get('ext', '.srt').upper()})",
            'type': 'external',
            'url': f"/api/subtitle/{video_id}?type=external&idx={idx}"
        })
    for sub in tracks.get('subtitle_tracks', []):
        combined_subs.append({
            'index': sub['index'],
            'label': sub['label'],
            'type': 'embedded',
            'url': f"/api/subtitle/{video_id}?track={sub['index']}"
        })

    return jsonify({
        'success': True,
        'video_id': video_id,
        'title': video['title'],
        'audio_tracks': tracks.get('audio_tracks', []),
        'subtitle_tracks': combined_subs,
        'quality': video.get('quality', '1080p HD'),
        'primary_audio': video.get('audio', '5.1 Surround'),
        'available_qualities': ['direct', '4k', '1080p', '720p', '420p']
    })

@app.route('/api/subtitle/<video_id>')
def api_subtitle(video_id):
    video = library.get_video_by_id(video_id)
    if not video:
        return Response("WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\n[No Subtitles Available]\n", mimetype='text/vtt')

    path = video['full_path']
    track_idx = request.args.get('track', None)

    # 1. External subtitle file on disk (if explicitly requested or if no track specified and external exists)
    if track_idx is None and video.get('subtitles'):
        sub_info = video['subtitles'][0]
        sub_path = sub_info.get('path')
        if sub_path and os.path.exists(sub_path):
            try:
                with open(sub_path, 'r', encoding='utf-8', errors='replace') as f:
                    content = f.read()
                if sub_path.lower().endswith('.srt'):
                    vtt_content = srt_to_vtt(content)
                    return Response(vtt_content, mimetype='text/vtt; charset=utf-8')
                else:
                    return Response(content, mimetype='text/vtt; charset=utf-8')
            except Exception as e:
                logger.error(f"Error reading external subtitle {sub_path}: {e}")

    # 2. Embedded subtitle extraction via cached engine
    try:
        target_track = int(track_idx) if (track_idx is not None and str(track_idx).isdigit()) else 0
    except (ValueError, TypeError):
        target_track = 0

    cached_file = get_or_extract_subtitle(path, video_id, target_track)
    if cached_file and os.path.exists(cached_file):
        try:
            with open(cached_file, 'r', encoding='utf-8', errors='replace') as f:
                content = f.read()
            return Response(content, mimetype='text/vtt; charset=utf-8')
        except Exception as e:
            logger.error(f"Error reading cached subtitle {cached_file}: {e}")

    return Response("WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\n[No Subtitles Available]\n", mimetype='text/vtt')

@app.route('/api/stream/<video_id>')
def api_stream(video_id):
    """
    Direct Master Streaming endpoint:
    Uses standard HTTP 206 Partial Content byte-range streaming.
    - Zero CPU overhead (no transcoding or FFmpeg subprocess during playback).
    - Instant timeline seeking across full video duration.
    - Lossless master bitstream delivery.
    """
    clean_id = video_id.split('.')[0]
    video = library.get_video_by_id(clean_id)
    if not video:
        return Response("Video not found", status=404)

    path = video['full_path']
    if not os.path.exists(path):
        return Response("Video file not found on disk", status=404)

    file_size = os.path.getsize(path)
    content_type = get_mimetype(path)
    if path.lower().endswith('.mkv'):
        content_type = 'video/mp4'
    chunk_size = 1536 * 1024  # 1.5MB fast master buffer

    range_header = request.headers.get('Range', None)
    if not range_header:
        def full_file_stream():
            with open(path, 'rb') as f:
                while chunk := f.read(chunk_size):
                    yield chunk

        resp = Response(full_file_stream(), status=200, mimetype=content_type)
        resp.headers['Content-Length'] = str(file_size)
        resp.headers['Accept-Ranges'] = 'bytes'
        return resp

    try:
        byte_units, byte_range = range_header.split('=')
        if byte_units.strip() != 'bytes':
            return Response("Invalid Range unit", status=416)
        
        parts = byte_range.split('-')
        start = int(parts[0]) if parts[0] else 0
        end = int(parts[1]) if len(parts) > 1 and parts[1] else file_size - 1
        
        if start >= file_size or end >= file_size or start > end:
            resp = Response(status=416)
            resp.headers['Content-Range'] = f'bytes */{file_size}'
            return resp

        length = (end - start) + 1

        def partial_file_stream(start_pos, total_len, block_sz):
            remaining = total_len
            with open(path, 'rb') as f:
                f.seek(start_pos)
                while remaining > 0:
                    read_size = min(block_sz, remaining)
                    chunk = f.read(read_size)
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk

        resp = Response(partial_file_stream(start, length, chunk_size), status=206, mimetype=content_type)
        resp.headers['Content-Range'] = f'bytes {start}-{end}/{file_size}'
        resp.headers['Content-Length'] = str(length)
        resp.headers['Accept-Ranges'] = 'bytes'
        resp.headers['Cache-Control'] = 'no-cache'
        return resp
    except Exception as e:
        logger.error(f"Range streaming error for {path}: {e}")
        return Response(f"Streaming error: {e}", status=500)

@app.route('/api/stream/<video_id>.<ext>')
def api_stream_with_ext(video_id, ext):
    return api_stream(video_id)

@app.route('/api/hls/<video_id>/playlist.m3u8')
def api_hls_playlist(video_id):
    """Direct redirect to zero-CPU direct master stream to eliminate transcoding overhead."""
    clean_id = video_id.split('.')[0]
    return redirect(f"/api/stream/{clean_id}.mp4")

@app.route('/api/hls/<video_id>/seg_<int:seg_num>.ts')
def api_hls_segment(video_id, seg_num):
    clean_id = video_id.split('.')[0]
    return redirect(f"/api/stream/{clean_id}.mp4")

# ================= VLC INTEGRATION ENDPOINTS =================

@app.route('/api/vlc/<video_id>')
def api_vlc_playlist(video_id):
    """Generates an .m3u playlist file for instant playback in VLC on any device (PC, Mac, Android, iOS, TV)."""
    video = library.get_video_by_id(video_id)
    if not video:
        return Response("Video not found", status=404)

    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""
    stream_url = f"http://{lan_ip}{port_suffix}/api/stream/{video_id}?mode=direct"

    clean_name = re.sub(r'[\/:*?"<>|]', '_', video['title'])
    m3u_content = f"#EXTM3U\n#EXTINF:-1,{video['title']}\n{stream_url}\n"
    resp = Response(m3u_content, mimetype='application/x-mpegurl; charset=utf-8')
    resp.headers['Content-Disposition'] = f'attachment; filename="{clean_name}.m3u"'
    return resp

@app.route('/api/vlc_launch/<video_id>', methods=['POST', 'GET'])
def api_vlc_launch(video_id):
    """Launches desktop VLC player on the host PC directly."""
    video = library.get_video_by_id(video_id)
    if not video:
        return jsonify({'success': False, 'error': 'Video not found'}), 404

    vlc_bin = find_vlc()
    if not vlc_bin:
        return jsonify({'success': False, 'error': 'VLC Media Player was not found installed on this PC.'}), 404

    file_path = video['full_path']
    try:
        subprocess.Popen([vlc_bin, file_path])
        return jsonify({'success': True, 'message': f"Launched '{video['title']}' in VLC Player!"})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/vlc_info')
def api_vlc_info():
    vlc_bin = find_vlc()
    return jsonify({
        'vlc_installed': vlc_bin is not None,
        'vlc_path': vlc_bin or ''
    })

# ================= ADMIN DASHBOARD ROUTES =================

@app.route('/admin')
@app.route('/admin/dashboard')
def page_admin():
    port = _cached_port or get_server_port()
    lan_ip = _cached_lan_ip or get_lan_ip()
    port_suffix = f":{port}" if port != 80 else ""
    return render_template(
        'admin.html',
        server_info={'lan_ip': lan_ip, 'port': port, 'lan_url': f"http://{lan_ip}{port_suffix}"},
        site_settings=metadata_manager.get_site_settings()
    )

@app.route('/api/admin/stats')
def api_admin_stats():
    root_dir = library.root_dir
    total_bytes, used_bytes, free_bytes = 0, 0, 0
    try:
        usage = shutil.disk_usage(root_dir)
        total_bytes, used_bytes, free_bytes = usage.total, usage.used, usage.free
    except Exception:
        pass
    
    return jsonify({
        'total_videos': len(library.videos),
        'movies_count': len(library.movies),
        'series_count': len(library.series_list),
        'storage_path': root_dir,
        'disk_total': format_file_size(total_bytes),
        'disk_used': format_file_size(used_bytes),
        'disk_free': format_file_size(free_bytes),
        'disk_percent': round((used_bytes / total_bytes * 100), 1) if total_bytes > 0 else 0,
        'ffmpeg_available': find_ffmpeg() is not None,
        'vlc_available': find_vlc() is not None,
        'site_settings': metadata_manager.get_site_settings()
    })

@app.route('/api/admin/update_item', methods=['POST'])
def api_admin_update_item():
    data = request.get_json(force=True, silent=True) or {}
    video_id = data.get('id')
    if not video_id:
        return jsonify({'success': False, 'error': 'Missing video id'}), 400

    metadata_manager.update_item_metadata(video_id, data)
    catalog = library.scan()
    return jsonify({'success': True, 'catalog': catalog})

@app.route('/api/admin/update_series', methods=['POST'])
def api_admin_update_series():
    data = request.get_json(force=True, silent=True) or {}
    series_id = data.get('id')
    if not series_id:
        return jsonify({'success': False, 'error': 'Missing series id'}), 400

    metadata_manager.update_series_metadata(series_id, data)
    catalog = library.scan()
    return jsonify({'success': True, 'catalog': catalog})

@app.route('/api/admin/assign_series', methods=['POST'])
def api_admin_assign_series():
    data = request.get_json(force=True, silent=True) or {}
    video_id = data.get('video_id')
    series_title = data.get('series_title', '').strip()
    season = data.get('season', 1)
    episode = data.get('episode', 1)
    ep_title = data.get('title')

    if not video_id or not series_title:
        return jsonify({'success': False, 'error': 'video_id and series_title are required'}), 400

    metadata_manager.assign_video_to_series(video_id, series_title, season, episode, ep_title)
    catalog = library.scan()
    return jsonify({'success': True, 'catalog': catalog})

@app.route('/api/admin/remove_from_series', methods=['POST'])
def api_admin_remove_from_series():
    data = request.get_json(force=True, silent=True) or {}
    video_id = data.get('video_id')
    if not video_id:
        return jsonify({'success': False, 'error': 'Missing video_id'}), 400

    metadata_manager.remove_video_from_series(video_id)
    catalog = library.scan()
    return jsonify({'success': True, 'catalog': catalog})

@app.route('/api/admin/update_site', methods=['POST'])
def api_admin_update_site():
    data = request.get_json(force=True, silent=True) or {}
    updated = metadata_manager.update_site_settings(data)
    return jsonify({'success': True, 'site_settings': updated})

# ================= SHOWCASE & CREATION API ENDPOINTS =================

CUSTOM_POSTERS_DIR = os.path.join(NIRA_TEMP_ROOT, 'posters')
os.makedirs(CUSTOM_POSTERS_DIR, exist_ok=True)

@app.route('/api/poster/upload', methods=['POST'])
def api_poster_upload():
    """Allows uploading custom posters (jpg, png, webp)."""
    file = request.files.get('file')
    if not file:
        return jsonify({'success': False, 'error': 'No file uploaded'}), 400

    filename = file.filename or 'poster.jpg'
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ['.jpg', '.jpeg', '.png', '.webp', '.svg']:
        ext = '.jpg'

    safe_name = f"poster_{uuid.uuid4().hex[:12]}{ext}"
    dest = os.path.join(CUSTOM_POSTERS_DIR, safe_name)
    file.save(dest)
    return jsonify({
        'success': True,
        'poster_url': f"/api/custom_poster/{safe_name}"
    })

@app.route('/api/custom_poster/<filename>')
def api_custom_poster(filename):
    safe_name = os.path.basename(filename)
    dest = os.path.join(CUSTOM_POSTERS_DIR, safe_name)
    if os.path.exists(dest):
        resp = send_file(dest, mimetype=get_mimetype(dest))
        resp.headers['Cache-Control'] = 'public, max-age=86400'
        return resp
    return Response("Poster not found", status=404)

@app.route('/api/showcase', methods=['GET'])
def api_get_showcase():
    return jsonify({'success': True, 'showcase': metadata_manager.get_showcase()})

@app.route('/api/showcase/create', methods=['POST'])
def api_create_showcase():
    data = request.get_json(force=True, silent=True) or {}
    item_type = data.get('type', 'movie').lower()
    title = data.get('title', '').strip()
    if not title:
        return jsonify({'success': False, 'error': 'Title is required'}), 400

    slug = data.get('slug', '').strip()
    year = data.get('year', '')
    description = data.get('description', '')
    poster_url = data.get('poster_url', '')
    tags = data.get('tags')
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(',') if t.strip()]

    item_id = data.get('id')

    if item_type == 'series':
        seasons = data.get('seasons', {'1': []})
        item = metadata_manager.save_showcase_series(
            title=title,
            slug=slug,
            seasons_data=seasons,
            description=description,
            year=year,
            poster_url=poster_url,
            tags=tags,
            item_id=item_id
        )
    else:
        video_id = data.get('video_id', '').strip()
        item = metadata_manager.save_showcase_movie(
            title=title,
            slug=slug,
            video_id=video_id,
            description=description,
            year=year,
            poster_url=poster_url,
            tags=tags,
            item_id=item_id
        )

    # Re-scan or refresh catalog
    catalog = library.scan()
    return jsonify({'success': True, 'item': item, 'catalog': catalog})

@app.route('/api/showcase/delete', methods=['POST'])
def api_delete_showcase():
    data = request.get_json(force=True, silent=True) or {}
    ident = data.get('id') or data.get('slug')
    if not ident:
        return jsonify({'success': False, 'error': 'Item identifier required'}), 400

    deleted = metadata_manager.delete_showcase_item(ident)
    catalog = library.scan()
    return jsonify({'success': deleted, 'catalog': catalog})

@app.route('/api/available_videos', methods=['GET'])
def api_available_videos():
    """Returns a list of all scanned videos in storage for file assignment in Movie/Series builder."""
    videos = []
    for v in library.videos:
        videos.append({
            'id': v['id'],
            'title': v['title'],
            'rel_path': v['rel_path'],
            'size': v.get('size', ''),
            'quality': v.get('quality', '1080p'),
            'poster_url': v['poster_url'],
            'stream_url': v['stream_url'],
            'is_series': v.get('is_series', False)
        })
    videos.sort(key=lambda x: x['rel_path'].lower())
    return jsonify({'success': True, 'videos': videos, 'count': len(videos)})

# ================= 1-CLICK QUICK ADD & SMART FOLDER IMPORT =================

@app.route('/api/quick_add/candidates', methods=['GET'])
def api_quick_add_candidates():
    """
    Returns detected series, movies, and series folders ready for 1-click publishing.
    """
    showcase = metadata_manager.get_showcase()
    showcase_slugs = {str(it.get('slug', '')).lower() for it in showcase}
    showcase_video_ids = {str(it.get('video_id', '')).lower() for it in showcase if it.get('type') == 'movie'}
    showcase_series_titles = {str(it.get('title', '')).lower() for it in showcase if it.get('type') == 'series'}

    series_candidates = []
    for s in library.series_list:
        slug = metadata_manager.slugify(s['title'])
        is_added = (slug in showcase_slugs) or (s['title'].lower() in showcase_series_titles)
        series_candidates.append({
            'id': s['id'],
            'title': s['title'],
            'slug': slug,
            'year': s.get('year', '2024'),
            'quality': s.get('quality', '1080p HD'),
            'poster_url': s.get('poster_url', ''),
            'total_episodes': s.get('total_episodes', 0),
            'seasons_count': len(s.get('seasons', {})),
            'already_added': is_added
        })

    movie_candidates = []
    for m in library.movies:
        slug = metadata_manager.slugify(m['title'])
        is_added = (slug in showcase_slugs) or (m['id'].lower() in showcase_video_ids)
        movie_candidates.append({
            'id': m['id'],
            'title': m['title'],
            'slug': slug,
            'year': m.get('year', '2024'),
            'quality': m.get('quality', '1080p FHD'),
            'size': m.get('size', ''),
            'poster_url': m.get('poster_url', ''),
            'rel_path': m.get('rel_path', ''),
            'already_added': is_added
        })

    # Group all videos by relative folder for smart series detection
    folders_map = {}
    for v in library.videos:
        parts = Path(v['rel_path']).parts
        if len(parts) > 1:
            folder_name = os.path.dirname(v['rel_path']).replace('\\', '/')
            if folder_name not in folders_map:
                folders_map[folder_name] = []
            folders_map[folder_name].append(v)

    folder_candidates = []
    for f_path, v_list in sorted(folders_map.items()):
        folder_candidates.append({
            'folder': f_path,
            'count': len(v_list),
            'sample_title': Path(f_path).name
        })

    return jsonify({
        'success': True,
        'series': series_candidates,
        'movies': movie_candidates,
        'folders': folder_candidates,
        'total_detected': len(series_candidates) + len(movie_candidates)
    })

@app.route('/api/quick_add/import', methods=['POST'])
def api_quick_add_import():
    """
    1-Click import of a detected series, movie, folder, or batch import all.
    """
    data = request.get_json(force=True, silent=True) or {}
    import_all = data.get('import_all', False)

    if import_all:
        imported = []
        for s in library.series_list:
            slug = metadata_manager.slugify(s['title'])
            seasons_formatted = {}
            for s_num, eps in s.get('seasons', {}).items():
                seasons_formatted[str(s_num)] = []
                for idx, ep in enumerate(eps):
                    ep_num = ep.get('episode') or (idx + 1)
                    seasons_formatted[str(s_num)].append({
                        'episode': int(ep_num),
                        'title': ep.get('title') or f'Episode {ep_num}',
                        'video_id': ep['id']
                    })
            it = metadata_manager.save_showcase_series(
                title=s['title'],
                slug=slug,
                seasons_data=seasons_formatted,
                description=s.get('description', ''),
                year=s.get('year', '2024'),
                poster_url=s.get('poster_url', ''),
                tags=s.get('tags', ['TV Series'])
            )
            imported.append(it)

        for m in library.movies:
            slug = metadata_manager.slugify(m['title'])
            it = metadata_manager.save_showcase_movie(
                title=m['title'],
                slug=slug,
                video_id=m['id'],
                description=m.get('description', ''),
                year=m.get('year', '2024'),
                poster_url=m.get('poster_url', ''),
                tags=m.get('tags', ['Movie'])
            )
            imported.append(it)

        catalog = library.scan()
        return jsonify({'success': True, 'imported_count': len(imported), 'catalog': catalog})

    item_type = data.get('type', 'movie').lower()

    if item_type == 'series':
        series_id = data.get('series_id') or data.get('id')
        found_series = None
        for s in library.series_list:
            if str(s.get('id')) == str(series_id) or s.get('slug') == series_id or metadata_manager.slugify(s.get('title', '')) == str(series_id):
                found_series = s
                break

        if not found_series and data.get('folder'):
            folder = data.get('folder')
            matching_videos = [v for v in library.videos if v['rel_path'].replace('\\', '/').startswith(folder)]
            if matching_videos:
                matching_videos.sort(key=lambda v: (v.get('season') or 1, v.get('episode') or 0, v['rel_path']))
                seasons_formatted = {}
                for idx, v in enumerate(matching_videos):
                    s_num = str(v.get('season') or 1)
                    if s_num not in seasons_formatted:
                        seasons_formatted[s_num] = []
                    ep_num = v.get('episode') or (len(seasons_formatted[s_num]) + 1)
                    seasons_formatted[s_num].append({
                        'episode': int(ep_num),
                        'title': v.get('title') or f'Episode {ep_num}',
                        'video_id': v['id']
                    })
                title = data.get('title') or Path(folder).name
                slug = metadata_manager.slugify(data.get('slug') or title)
                poster = data.get('poster_url') or matching_videos[0].get('poster_url', '')
                saved = metadata_manager.save_showcase_series(
                    title=title,
                    slug=slug,
                    seasons_data=seasons_formatted,
                    year=data.get('year', '2024'),
                    poster_url=poster,
                    tags=['TV Series']
                )
                catalog = library.scan()
                return jsonify({'success': True, 'entry': saved, 'item': saved, 'catalog': catalog})

        if not found_series:
            return jsonify({'success': False, 'error': 'Series not found in scan'}), 404

        title = data.get('title') or found_series['title']
        slug = metadata_manager.slugify(data.get('slug') or title)
        seasons_formatted = {}
        for s_num, eps in found_series.get('seasons', {}).items():
            seasons_formatted[str(s_num)] = []
            for idx, ep in enumerate(eps):
                ep_num = ep.get('episode') or (idx + 1)
                seasons_formatted[str(s_num)].append({
                    'episode': int(ep_num),
                    'title': ep.get('title') or f'Episode {ep_num}',
                    'video_id': ep['id']
                })

        saved = metadata_manager.save_showcase_series(
            title=title,
            slug=slug,
            seasons_data=seasons_formatted,
            description=found_series.get('description', ''),
            year=data.get('year') or found_series.get('year', '2024'),
            poster_url=data.get('poster_url') or found_series.get('poster_url', ''),
            tags=found_series.get('tags', ['TV Series'])
        )
        catalog = library.scan()
        return jsonify({'success': True, 'entry': saved, 'item': saved, 'catalog': catalog})

    else: # Movie
        video_id = data.get('video_id') or data.get('id')
        video = library.get_video_by_id(video_id) if video_id else None
        if not video:
            return jsonify({'success': False, 'error': 'Movie video not found'}), 404

        title = data.get('title') or video['title']
        slug = metadata_manager.slugify(data.get('slug') or title)
        saved = metadata_manager.save_showcase_movie(
            title=title,
            slug=slug,
            video_id=video['id'],
            description=video.get('description', ''),
            year=data.get('year') or video.get('year', '2024'),
            poster_url=data.get('poster_url') or video.get('poster_url', ''),
            tags=video.get('tags', ['Movie'])
        )
        catalog = library.scan()
        return jsonify({'success': True, 'entry': saved, 'item': saved, 'catalog': catalog})

@app.route('/api/quick_add/folder_episodes', methods=['GET'])
def api_quick_add_folder_episodes():
    folder = request.args.get('folder', '').strip().replace('\\', '/')
    if not folder:
        return jsonify({'success': False, 'error': 'No folder specified'}), 400

    matching = [v for v in library.videos if v['rel_path'].replace('\\', '/').startswith(folder)]
    if not matching:
        return jsonify({'success': False, 'error': 'No videos in folder'}), 404

    # Group by season
    seasons = {}
    for idx, v in enumerate(matching):
        s_num = str(v.get('season') or 1)
        if s_num not in seasons:
            seasons[s_num] = []
        ep_num = v.get('episode') or (len(seasons[s_num]) + 1)
        seasons[s_num].append({
            'episode': int(ep_num),
            'title': v.get('title') or f"Episode {ep_num}",
            'video_id': v['id'],
            'rel_path': v['rel_path'],
            'size': v.get('size', ''),
            'quality': v.get('quality', '1080p')
        })

    for s_num in seasons:
        seasons[s_num].sort(key=lambda x: x['episode'])

    title_guess = Path(folder).name
    slug_guess = metadata_manager.slugify(title_guess)
    poster_guess = matching[0].get('poster_url', '')

    return jsonify({
        'success': True,
        'title': title_guess,
        'slug': slug_guess,
        'poster_url': poster_guess,
        'year': matching[0].get('year', '2024'),
        'seasons': seasons,
        'total_episodes': len(matching)
    })

# ================= FILE SYSTEM & MOVIE SAVER ROUTES =================

UPLOAD_TEMP_DIR = os.path.join(NIRA_TEMP_ROOT, 'uploads')
os.makedirs(UPLOAD_TEMP_DIR, exist_ok=True)

active_downloads = {}

def _download_worker(download_id, url, dest_path):
    import urllib.request
    temp_dl_path = os.path.join(UPLOAD_TEMP_DIR, f"dl_{download_id}_{os.path.basename(dest_path)}.part")
    try:
        active_downloads[download_id]['status'] = 'downloading'
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 NiraServer/1.0'})
        with urllib.request.urlopen(req, timeout=30) as response, open(temp_dl_path, 'wb') as out_file:
            total_length = response.getheader('content-length')
            if total_length:
                total_length = int(total_length)
                active_downloads[download_id]['total_bytes'] = total_length
            
            downloaded = 0
            block_sz = 64 * 1024
            while True:
                buffer = response.read(block_sz)
                if not buffer:
                    break
                downloaded += len(buffer)
                out_file.write(buffer)
                active_downloads[download_id]['downloaded_bytes'] = downloaded
                if total_length:
                    active_downloads[download_id]['progress'] = round((downloaded / total_length) * 100, 1)

        if os.path.exists(dest_path):
            os.remove(dest_path)
        shutil.move(temp_dl_path, dest_path)
        active_downloads[download_id]['status'] = 'completed'
        active_downloads[download_id]['progress'] = 100.0
        library.scan()
    except Exception as e:
        if os.path.exists(temp_dl_path):
            try:
                os.remove(temp_dl_path)
            except Exception:
                pass
        active_downloads[download_id]['status'] = 'error'
        active_downloads[download_id]['error'] = str(e)

@app.route('/api/fs/list')
def api_fs_list():
    rel = request.args.get('path', '').strip('/\\')
    root = library.root_dir
    target = os.path.abspath(os.path.join(root, rel))
    if not target.startswith(root):
        return jsonify({'error': 'Access denied'}), 403
    if not os.path.exists(target):
        return jsonify({'error': 'Path not found'}), 404

    items = []
    try:
        for f in sorted(os.listdir(target)):
            if f.startswith('.'):
                continue
            full = os.path.join(target, f)
            is_dir = os.path.isdir(full)
            stat = os.stat(full)
            ext = os.path.splitext(f)[1].lower() if not is_dir else ''
            items.append({
                'name': f,
                'is_dir': is_dir,
                'size': format_file_size(stat.st_size) if not is_dir else '',
                'size_bytes': stat.st_size if not is_dir else 0,
                'mtime': stat.st_mtime,
                'ext': ext,
                'rel_path': os.path.relpath(full, root).replace('\\', '/')
            })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

    current_rel = os.path.relpath(target, root).replace('\\', '/')
    if current_rel == '.':
        current_rel = ''

    return jsonify({
        'current_path': current_rel,
        'root_dir': root,
        'items': items
    })

@app.route('/api/fs/mkdir', methods=['POST'])
def api_fs_mkdir():
    data = request.get_json(force=True, silent=True) or {}
    rel_parent = data.get('parent', '').strip('/\\')
    folder_name = data.get('name', '').strip()
    if not folder_name:
        return jsonify({'success': False, 'error': 'Folder name required'}), 400

    root = library.root_dir
    target = os.path.abspath(os.path.join(root, rel_parent, folder_name))
    if not target.startswith(root):
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    try:
        os.makedirs(target, exist_ok=True)
        return jsonify({'success': True, 'path': os.path.relpath(target, root).replace('\\', '/')})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/fs/rename', methods=['POST'])
def api_fs_rename():
    data = request.get_json(force=True, silent=True) or {}
    old_rel = data.get('old_path', '').strip('/\\')
    new_name = data.get('new_name', '').strip()
    if not old_rel or not new_name:
        return jsonify({'success': False, 'error': 'Paths required'}), 400

    root = library.root_dir
    old_full = os.path.abspath(os.path.join(root, old_rel))
    parent = os.path.dirname(old_full)
    new_full = os.path.abspath(os.path.join(parent, new_name))

    if not old_full.startswith(root) or not new_full.startswith(root):
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    try:
        os.rename(old_full, new_full)
        library.scan()
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/fs/move', methods=['POST'])
def api_fs_move():
    data = request.get_json(force=True, silent=True) or {}
    src_rel = data.get('src_path', '').strip('/\\')
    dest_dir_rel = data.get('dest_dir', '').strip('/\\')

    root = library.root_dir
    src_full = os.path.abspath(os.path.join(root, src_rel))
    dest_dir_full = os.path.abspath(os.path.join(root, dest_dir_rel))

    if not src_full.startswith(root) or not dest_dir_full.startswith(root):
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    try:
        dest_file = os.path.join(dest_dir_full, os.path.basename(src_full))
        shutil.move(src_full, dest_file)
        library.scan()
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/fs/delete', methods=['POST'])
def api_fs_delete():
    data = request.get_json(force=True, silent=True) or {}
    target_rel = data.get('path', '').strip('/\\')
    if not target_rel:
        return jsonify({'success': False, 'error': 'Path required'}), 400

    root = library.root_dir
    target = os.path.abspath(os.path.join(root, target_rel))
    if not target.startswith(root) or target == root:
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    try:
        if os.path.isdir(target):
            shutil.rmtree(target)
        else:
            os.remove(target)
        library.scan()
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/fs/upload', methods=['POST'])
def api_fs_upload():
    """
    Chunked or standard file upload for media storage.
    Supports multi-gigabyte video files with resume/chunk streaming.
    """
    root = library.root_dir
    target_rel = request.form.get('target_dir', '').strip('/\\')
    target_folder = os.path.abspath(os.path.join(root, target_rel))
    if not target_folder.startswith(root):
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    os.makedirs(target_folder, exist_ok=True)

    file = request.files.get('file')
    if not file:
        return jsonify({'success': False, 'error': 'No file uploaded'}), 400

    filename = request.form.get('filename') or file.filename
    filename = os.path.basename(filename)

    chunk_index = int(request.form.get('chunk_index', 0))
    total_chunks = int(request.form.get('total_chunks', 1))

    dest_path = os.path.join(target_folder, filename)

    def _find_uploaded_video(p):
        for v in library.videos:
            if os.path.abspath(v.get('full_path', '')) == os.path.abspath(p):
                return {
                    'id': v['id'],
                    'title': v['title'],
                    'rel_path': v['rel_path'],
                    'stream_url': v['stream_url'],
                    'poster_url': v['poster_url'],
                    'quality': v.get('quality', '1080p'),
                    'size': v.get('size', '')
                }
        return None

    if total_chunks <= 1:
        file.save(dest_path)
        library.scan()
        v_info = _find_uploaded_video(dest_path)
        return jsonify({'success': True, 'completed': True, 'path': dest_path, 'filename': filename, 'video': v_info})

    # Chunked assembly in Windows Temp folder (never pollutes server/repo directory)
    part_key = hashlib.md5(os.path.abspath(dest_path).encode('utf-8')).hexdigest()
    part_path = os.path.join(UPLOAD_TEMP_DIR, f"{part_key}_{filename}.part")
    mode = 'wb' if chunk_index == 0 else 'ab'
    with open(part_path, mode) as f:
        file.save(f)

    if chunk_index == total_chunks - 1:
        if os.path.exists(dest_path):
            os.remove(dest_path)
        shutil.move(part_path, dest_path)
        library.scan()
        v_info = _find_uploaded_video(dest_path)
        return jsonify({'success': True, 'completed': True, 'path': dest_path, 'filename': filename, 'video': v_info})

    return jsonify({'success': True, 'completed': False, 'chunk': chunk_index})

@app.route('/api/fs/download_url', methods=['POST'])
def api_fs_download_url():
    import time
    data = request.get_json(force=True, silent=True) or {}
    url = data.get('url', '').strip()
    filename = data.get('filename', '').strip()
    target_rel = data.get('target_dir', '').strip('/\\')

    if not url:
        return jsonify({'success': False, 'error': 'URL required'}), 400

    if not filename:
        filename = os.path.basename(url.split('?')[0]) or 'downloaded_movie.mp4'

    root = library.root_dir
    target_folder = os.path.abspath(os.path.join(root, target_rel))
    if not target_folder.startswith(root):
        return jsonify({'success': False, 'error': 'Access denied'}), 403

    os.makedirs(target_folder, exist_ok=True)
    dest_path = os.path.join(target_folder, filename)

    download_id = hashlib.md5(f"{url}_{time.time()}".encode()).hexdigest()[:10]
    active_downloads[download_id] = {
        'id': download_id,
        'filename': filename,
        'url': url,
        'status': 'starting',
        'progress': 0.0,
        'downloaded_bytes': 0,
        'total_bytes': 0
    }

    threading.Thread(target=_download_worker, args=(download_id, url, dest_path), daemon=True).start()
    return jsonify({'success': True, 'download_id': download_id})

@app.route('/api/fs/download_status')
def api_fs_download_status():
    return jsonify({'downloads': list(active_downloads.values())})

@app.route('/api/fs/auto_organize', methods=['POST'])
def api_fs_auto_organize():
    data = request.get_json(force=True, silent=True) or {}
    file_rel = data.get('file_path', '').strip('/\\')
    if not file_rel:
        return jsonify({'success': False, 'error': 'file_path required'}), 400

    root = library.root_dir
    file_full = os.path.abspath(os.path.join(root, file_rel))
    if not file_full.startswith(root) or not os.path.exists(file_full):
        return jsonify({'success': False, 'error': 'File not found'}), 404

    filename = os.path.basename(file_full)
    from media_scanner import clean_title
    parsed = clean_title(filename)
    folder_name = f"{parsed['title']} ({parsed['year']})" if parsed.get('year') else parsed['title']

    parent_dir = os.path.dirname(file_full)
    target_folder = os.path.join(parent_dir, folder_name)
    os.makedirs(target_folder, exist_ok=True)

    dest_file = os.path.join(target_folder, filename)
    shutil.move(file_full, dest_file)
    library.scan()

    return jsonify({'success': True, 'new_path': os.path.relpath(dest_file, root).replace('\\', '/')})

def print_startup_banner(port, interfaces):
    iface_lines = []
    for iface in interfaces:
        iface_lines.append(f"  * {iface['name']}:\n     {iface['url']}")
    
    iface_text = "\n\n".join(iface_lines)

    banner = f"""
======================================================================
  _   _ _____ _____            _______      __
 | \\ | |_   _|  __ \\     /\\   |__   __|\\ \\   / /
 |  \\| | | | | |__) |   /  \\     | |    \\ \\_/ / 
 | . ` | | | |  _  /   / /\\ \\    | |     \\   /  
 | |\\  |_| |_| | \\ \\  / ____ \\   | |      | |   
 |_| \\_|_____|_|  \\_\\/_/    \\_\\  |_|      |_|   
 
             NETFLIX & HOTSTAR STYLE LAN STREAMING
======================================================================
 [*] Target Media Folder: {library.root_dir}
 [*] Indexed Videos:      {len(library.videos)} video(s)
 [*] Standalone Movies:   {len(library.movies)}
 [*] TV Series / Shows:   {len(library.series_list)}
 --------------------------------------------------------------------
  STREAMING IS READY ON YOUR LOCAL NETWORK!
  
  * Access from this PC:
     http://localhost:{port}
  
  * Access from Other Devices (Smart TV, Phones, Laptops on Wi-Fi):
{iface_text}
 ====================================================================
 [*] Tip: If another device cannot connect, run 'allow_firewall.bat'
     once as Administrator to allow Windows Firewall port 5000.
 ====================================================================
"""
    print(banner)

if __name__ == '__main__':
    # Precompute network info once (psutil is slow on Windows)
    _init_network_cache()
    port = _cached_port
    interfaces = _cached_interfaces
    print_startup_banner(port, interfaces)
    # Pre-warm thumbnails and embedded subtitles in background so browsing and subtitles are instant
    threading.Thread(target=_prewarm_thumbnails, daemon=True).start()
    threading.Thread(target=_prewarm_subtitles, daemon=True).start()
    # Prime the Windows TCP stack to eliminate ~2s first-connection delay
    threading.Thread(target=_warmup_tcp, args=(port,), daemon=True).start()
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
