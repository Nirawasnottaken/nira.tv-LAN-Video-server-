import os
import sys
import socket
import mimetypes
import logging
from flask import Flask, request, Response, jsonify, send_file, render_template
from flask_cors import CORS
from media_scanner import MediaLibrary, srt_to_vtt, generate_svg_poster, extract_video_thumbnail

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
from media_scanner import SuppressStderr

def find_ffmpeg():
    """Locates the FFmpeg binary on the system (WinGet, PATH, or local directories)."""
    p = shutil.which("ffmpeg")
    if p and os.path.exists(p):
        return p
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
    """Probes media file for audio tracks and embedded subtitle tracks."""
    if filepath in _tracks_cache:
        return _tracks_cache[filepath]

    ffprobe = find_ffprobe()
    if not ffprobe or not os.path.exists(filepath):
        return {'audio_tracks': [{'index': 0, 'label': 'Default Audio Track (Stereo/5.1)', 'lang': 'und', 'channels': 'Stereo/5.1'}], 'subtitle_tracks': []}

    cmd = [
        ffprobe,
        "-v", "quiet",
        "-print_format", "json",
        "-show_streams",
        filepath
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=6)
        data = json.loads(res.stdout)
        streams = data.get('streams', [])

        audio_tracks = []
        subtitle_tracks = []
        audio_idx = 0
        sub_idx = 0

        for s in streams:
            codec_type = s.get('codec_type')
            tags = s.get('tags', {}) or {}
            lang = tags.get('language') or tags.get('LANG') or 'und'
            title = tags.get('title') or tags.get('handler_name') or ''

            if codec_type == 'audio':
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

        result = {'audio_tracks': audio_tracks, 'subtitle_tracks': subtitle_tracks}
        _tracks_cache[filepath] = result
        return result
    except Exception as e:
        logger.warning(f"Failed to probe media streams for {filepath}: {e}")
        return {'audio_tracks': [{'index': 0, 'label': 'Default Audio Track', 'lang': 'und', 'channels': 'Stereo'}], 'subtitle_tracks': []}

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
        playlist_json=json.dumps(playlist),
        server_info={'lan_ip': lan_ip, 'port': port, 'lan_url': f"http://{lan_ip}{port_suffix}"}
    )

@app.route('/watch')
def page_watch_query():
    video_id = request.args.get('id')
    if video_id:
        return page_watch(video_id)
    return render_template('index.html')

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

    # 1. Embedded subtitle extraction via FFmpeg if requested
    if track_idx is not None and find_ffmpeg():
        try:
            cmd = [
                find_ffmpeg(),
                "-i", path,
                "-map", f"0:s:{track_idx}",
                "-f", "webvtt",
                "pipe:1"
            ]
            res = subprocess.run(cmd, capture_output=True, timeout=8)
            if res.returncode == 0 and res.stdout:
                return Response(res.stdout, mimetype='text/vtt; charset=utf-8')
        except Exception as e:
            logger.warning(f"Failed to extract embedded subtitle track {track_idx}: {e}")

    # 2. External subtitle file on disk
    if video.get('subtitles'):
        sub_info = video['subtitles'][0]
        sub_path = sub_info['path']
        if os.path.exists(sub_path):
            try:
                with open(sub_path, 'r', encoding='utf-8', errors='replace') as f:
                    content = f.read()
                if sub_path.lower().endswith('.srt'):
                    vtt_content = srt_to_vtt(content)
                    return Response(vtt_content, mimetype='text/vtt; charset=utf-8')
                else:
                    return Response(content, mimetype='text/vtt; charset=utf-8')
            except Exception as e:
                logger.error(f"Error reading subtitle {sub_path}: {e}")

    # 3. If no external file, try first embedded subtitle stream if available
    if find_ffmpeg():
        try:
            cmd = [
                find_ffmpeg(),
                "-i", path,
                "-map", "0:s:0",
                "-f", "webvtt",
                "pipe:1"
            ]
            res = subprocess.run(cmd, capture_output=True, timeout=8)
            if res.returncode == 0 and res.stdout and len(res.stdout) > 20:
                return Response(res.stdout, mimetype='text/vtt; charset=utf-8')
        except Exception:
            pass

    return Response("WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\n[No Subtitles Available]\n", mimetype='text/vtt')

@app.route('/api/stream/<video_id>')
def api_stream(video_id):
    """
    Video streaming endpoint with:
      - Direct / Stream (quality=direct): Full master bitstream with HTTP 206 Byte-Range requests.
      - 4K (quality=4k): 4K transcode pipe.
      - 1080p (quality=1080p): 1080p FHD transcode pipe.
      - 720p (quality=720p): 720p HD transcode pipe.
      - 420p / 480p (quality=420p): 420p SD mobile data-saver transcode pipe.
    """
    video = library.get_video_by_id(video_id)
    if not video:
        return Response("Video not found", status=404)

    path = video['full_path']
    if not os.path.exists(path):
        return Response("Video file not found on disk", status=404)

    mode = request.args.get('mode', request.args.get('quality', 'direct')).lower()
    audio_track = request.args.get('audio_track', None)
    ffmpeg_bin = find_ffmpeg()

    # Quality transcode presets
    quality_presets = {
        '4k': {'scale': "scale='min(3840,iw)':-2", 'crf': '20', 'maxrate': '8000k', 'bufsize': '16000k', 'audio_bitrate': '192k'},
        '1080p': {'scale': "scale='min(1920,iw)':-2", 'crf': '23', 'maxrate': '3500k', 'bufsize': '7000k', 'audio_bitrate': '128k'},
        '720p': {'scale': "scale='min(1280,iw)':-2", 'crf': '27', 'maxrate': '1400k', 'bufsize': '2800k', 'audio_bitrate': '96k'},
        'compressed': {'scale': "scale='min(1280,iw)':-2", 'crf': '27', 'maxrate': '1400k', 'bufsize': '2800k', 'audio_bitrate': '96k'},
        '420p': {'scale': "scale='min(720,iw)':-2", 'crf': '30', 'maxrate': '650k', 'bufsize': '1300k', 'audio_bitrate': '64k'},
        '480p': {'scale': "scale='min(854,iw)':-2", 'crf': '29', 'maxrate': '800k', 'bufsize': '1600k', 'audio_bitrate': '64k'},
        'low': {'scale': "scale='min(720,iw)':-2", 'crf': '30', 'maxrate': '650k', 'bufsize': '1300k', 'audio_bitrate': '64k'}
    }

    # Transcode Stream: On-the-fly hardware/CPU ultra-fast compression pipe
    if mode in quality_presets and ffmpeg_bin:
        preset = quality_presets[mode]
        start_sec = 0.0
        try:
            start_sec = float(request.args.get('start', 0.0))
        except (ValueError, TypeError):
            start_sec = 0.0

        # Build FFmpeg command with optional audio track selection
        cmd = [
            ffmpeg_bin,
            "-ss", str(max(0.0, start_sec)),
            "-i", path
        ]

        if audio_track is not None:
            cmd.extend(["-map", "0:v:0", "-map", f"0:a:{audio_track}"])

        cmd.extend([
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-tune", "zerolatency",
            "-crf", preset['crf'],
            "-maxrate", preset['maxrate'],
            "-bufsize", preset['bufsize'],
            "-vf", preset['scale'],
            "-c:a", "aac",
            "-b:a", preset['audio_bitrate'],
            "-ac", "2",
            "-f", "mp4",
            "-movflags", "frag_keyframe+empty_moov+default_base_moof",
            "pipe:1"
        ])

        def generate_transcoded():
            proc = None
            try:
                with SuppressStderr():
                    proc = subprocess.Popen(
                        cmd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL,
                        bufsize=64 * 1024
                    )
                while True:
                    data = proc.stdout.read(32 * 1024)
                    if not data:
                        break
                    yield data
            except GeneratorExit:
                pass
            finally:
                if proc:
                    try:
                        proc.terminate()
                        proc.kill()
                    except Exception:
                        pass

        resp = Response(generate_transcoded(), mimetype='video/mp4')
        resp.headers['Cache-Control'] = 'no-cache, no-store'
        resp.headers['Content-Disposition'] = 'inline'
        return resp

    # Direct Stream (or fallback): Standard byte-range 206 streaming for original quality
    file_size = os.path.getsize(path)
    content_type = get_mimetype(path)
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
    # Pre-warm thumbnails in background so poster requests are instant
    threading.Thread(target=_prewarm_thumbnails, daemon=True).start()
    # Prime the Windows TCP stack to eliminate ~2s first-connection delay
    threading.Thread(target=_warmup_tcp, args=(port,), daemon=True).start()
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
