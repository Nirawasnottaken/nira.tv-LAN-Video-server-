import os
import re
import hashlib
import time
import tempfile
from pathlib import Path
import metadata_manager

VIDEO_EXTENSIONS = {'.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v', '.ts', '.flv', '.wmv', '.3gp'}
SUBTITLE_EXTENSIONS = {'.srt', '.vtt', '.sub', '.ass'}
IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.svg'}

def get_target_directory(config_path='folder.txt'):
    """
    Reads the target directory path from folder.txt.
    Returns resolved absolute path.
    """
    if not os.path.exists(config_path):
        with open(config_path, 'w', encoding='utf-8') as f:
            f.write("# Path to your media folder\n./media\n")
        target_dir = "./media"
    else:
        with open(config_path, 'r', encoding='utf-8') as f:
            lines = f.readlines()
        target_dir = ""
        for line in lines:
            line = line.strip()
            if line and not line.startswith('#'):
                target_dir = line.strip('"\'')
                break
        if not target_dir:
            target_dir = "./media"

    resolved = os.path.abspath(target_dir)
    return resolved

# Silence OpenCV / FFmpeg C-level logs
os.environ["OPENCV_LOG_LEVEL"] = "OFF"
os.environ["OPENCV_FFMPEG_LOGLEVEL"] = "-8"
os.environ["OPENCV_VIDEOIO_DEBUG"] = "0"

class SuppressStderr:
    """Context manager to suppress low-level C stderr outputs (like OpenCV FFmpeg warnings)."""
    def __enter__(self):
        try:
            self.null_fd = os.open(os.devnull, os.O_RDWR)
            self.save_fd = os.dup(2)
            os.dup2(self.null_fd, 2)
        except Exception:
            self.save_fd = None

    def __exit__(self, exc_type, exc_val, exc_tb):
        if hasattr(self, 'save_fd') and self.save_fd is not None:
            try:
                os.dup2(self.save_fd, 2)
                os.close(self.save_fd)
                os.close(self.null_fd)
            except Exception:
                pass

def extract_tags(filename, rel_path, parsed, has_subtitles=False, ext="MP4"):
    """
    Extracts rich, searchable category and technical tags from filename,
    directory path, and metadata.
    """
    tags = []
    text_corpus = f"{filename} {rel_path}".lower()

    # 1. Primary Category Tag (Folder directly under root, e.g. "anime", "Marvel", "Tamil Cinemas")
    parts = Path(rel_path).parts
    if len(parts) > 1:
        top_folder = parts[0].strip()
        if top_folder.lower() not in ['media', '.', '', 'movies', 'series', '$recycle.bin']:
            cat_tag = top_folder.title() if top_folder.islower() else top_folder
            tags.append(cat_tag)

    # 2. Content Type
    if parsed.get('is_series'):
        if "TV Series" not in tags:
            tags.append("TV Series")
    else:
        if "Movie" not in tags:
            tags.append("Movie")

    # 3. Smart Genre keywords detection
    genre_keywords = {
        'Anime': ['anime', 'animation', 'edgerunners', 'cartoon', 'animated'],
        'Sci-Fi': ['sci-fi', 'scifi', 'space', 'cyberpunk', 'interstellar', 'dune', 'stranger.things', 'alien', 'matrix'],
        'Action': ['action', 'dark.knight', 'batman', 'avengers', 'mission', 'dune', 'war', 'fight', 'marvel'],
        'Crime': ['crime', 'breaking.bad', 'heist', 'joker', 'mafia', 'cop', 'detective'],
        'Drama': ['drama', 'breaking.bad', 'inception', 'emotional', 'life'],
        'Thriller': ['thriller', 'inception', 'suspense', 'mystery', 'psychological'],
        'Documentary': ['documentary', 'documentaries', 'planet.earth', 'nature', 'wildlife', 'history', 'bbc', 'discovery'],
        'Adventure': ['adventure', 'journey', 'expedition', 'planet', 'earth', 'interstellar'],
        'Mystery': ['mystery', 'stranger.things', 'investigation', 'secrets']
    }

    for genre, keywords in genre_keywords.items():
        if any(k in text_corpus for k in keywords):
            if genre not in tags:
                tags.append(genre)

    # 4. Video Quality & Source tags
    if re.search(r'\b(2160p|4k|uhd)\b', text_corpus):
        tags.append("4K UHD")
    elif re.search(r'\b(1080p|fhd)\b', text_corpus):
        tags.append("1080p FHD")
    elif re.search(r'\b(720p|hd)\b', text_corpus):
        tags.append("720p HD")

    if re.search(r'\bimax\b', text_corpus):
        tags.append("IMAX")
    if re.search(r'\bhdr\b', text_corpus):
        tags.append("HDR")
    if re.search(r'\bbluray\b', text_corpus):
        tags.append("BluRay")
    if re.search(r'\bremux\b', text_corpus):
        tags.append("Remux")
    if re.search(r'\b(webrip|web-dl)\b', text_corpus):
        tags.append("Web-DL")

    # 5. Audio tags
    if parsed.get('audio') == '7.1 Atmos' or 'atmos' in text_corpus:
        tags.append("7.1 Atmos")
    elif parsed.get('audio') == '5.1 Surround' or '5.1' in text_corpus:
        tags.append("5.1 Surround")
    elif parsed.get('audio') == 'Stereo':
        tags.append("Stereo")

    # 6. Feature tags
    if has_subtitles:
        tags.append("Subtitles")

    # 7. Year tag
    if parsed.get('year') and parsed['year'] != '2024':
        tags.append(parsed['year'])

    # Deduplicate while preserving order
    seen = set()
    unique_tags = []
    for t in tags:
        if t and t.strip() and t.strip() not in seen:
            seen.add(t.strip())
            unique_tags.append(t.strip())

    return unique_tags

def clean_title(filename):
    """
    Cleans movie, TV show, and Anime filenames to produce human-friendly titles,
    years, quality tags, and season/episode info.
    """
    name_without_ext = os.path.splitext(filename)[0]
    
    # Check for Season/Episode pattern (e.g., S01E02, [S1-01], S1-01, 1x02, Ep 02, [02])
    s_e_match = re.search(r'\[?[sS](\d{1,2})[\s\-_]*[eE]?(\d{1,3})\]?|(\d{1,2})x(\d{1,3})|[eE][pP](\d{1,3})|\[(\d{2,3})\]', name_without_ext)
    season = None
    episode = None
    if s_e_match:
        if s_e_match.group(1) and s_e_match.group(2):
            season = int(s_e_match.group(1))
            episode = int(s_e_match.group(2))
        elif s_e_match.group(3) and s_e_match.group(4):
            season = int(s_e_match.group(3))
            episode = int(s_e_match.group(4))
        elif s_e_match.group(5):
            season = 1
            episode = int(s_e_match.group(5))
        elif s_e_match.group(6):
            season = 1
            episode = int(s_e_match.group(6))

    # Detect Year (19xx or 20xx)
    year_match = re.search(r'\b(19\d\d|20\d\d)\b', name_without_ext)
    year = year_match.group(1) if year_match else None

    # Detect Quality
    quality = "1080p HD"
    if re.search(r'\b(2160p|4k|uhd)\b', name_without_ext, re.IGNORECASE):
        quality = "4K UHD"
    elif re.search(r'\b(1080p|fhd|bluray|bdrip|remux)\b', name_without_ext, re.IGNORECASE):
        quality = "1080p FHD"
    elif re.search(r'\b(720p|hdrip|web-dl|webrip)\b', name_without_ext, re.IGNORECASE):
        quality = "720p HD"

    # Detect Audio
    audio = "5.1 Surround"
    if re.search(r'\b(7\.1|truehd|atmos)\b', name_without_ext, re.IGNORECASE):
        audio = "7.1 Atmos"
    elif re.search(r'\b(stereo|2\.0|aac)\b', name_without_ext, re.IGNORECASE):
        audio = "Stereo"

    # Clean title text
    clean = name_without_ext
    # Strip site prefixes like www.1TamilMV.cafe -, www.Tamilrockers.ws -, etc.
    clean = re.sub(r'^(www\.[a-zA-Z0-9\.\-_]+\s*-\s*|https?://[^\s]+\s*-\s*|[a-zA-Z0-9\.\-_]+\.(?:com|org|net|io|in|me|tv|eu|fi|kids|tax|tips|yt|cafe)\s*-\s*)+', '', clean, flags=re.IGNORECASE)
    # Strip leading release tags like [AE], [S1-01], (1080p), etc.
    clean = re.sub(r'^(\[[^\]]*\]|\([^\)]*\)|\s)+', '', clean)
    # Strip handles / channels like @Animes_E, @Channel
    clean = re.sub(r'@[A-Za-z0-9_\.\-]+', '', clean)
    # Strip bracketed metadata tags like [HdRip], [Sub], [1080p]
    clean = re.sub(r'(\[[^\]]*\]|\([^\)]*\))', '', clean)
    
    cutoff_patterns = [
        r'[sS]\d{1,2}[eE]\d{1,3}.*',
        r'\d{1,2}x\d{1,3}.*',
        r'\b[eE][pP]\d{1,3}\b.*',
        r'\b(19\d\d|20\d\d)\b.*',
        r'\b(4k|2160p|1080p|720p|480p|bluray|bdrip|brrip|webrip|web-dl|hdrip|dvdrip|x264|x265|hevc|h264|aac|ac3|dts|repack|proper|imax|sub|dub|dual audio)\b.*'
    ]
    for pat in cutoff_patterns:
        match = re.search(pat, clean, flags=re.IGNORECASE)
        if match and match.start() > 1:
            clean = clean[:match.start()]
            break

    clean = re.sub(r'[\.\_\-]+', ' ', clean).strip()
    clean = re.sub(r'\s+', ' ', clean)
    clean = clean.title()

    if not clean:
        clean = name_without_ext

    return {
        'title': clean,
        'season': season,
        'episode': episode,
        'year': year or "2024",
        'quality': quality,
        'audio': audio,
        'is_series': season is not None
    }

def format_file_size(size_bytes):
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if size_bytes < 1024.0:
            return f"{size_bytes:.1f} {unit}" if unit in ['GB', 'TB'] else f"{int(size_bytes)} {unit}"
        size_bytes /= 1024.0
    return f"{size_bytes:.1f} PB"

def generate_video_id(rel_path):
    return hashlib.md5(rel_path.encode('utf-8')).hexdigest()[:12]

def srt_to_vtt(srt_content):
    vtt = ["WEBVTT\n"]
    lines = srt_content.replace('\r\n', '\n').split('\n')
    for line in lines:
        if '-->' in line:
            line = re.sub(r'(\d{2}:\d{2}:\d{2}),(\d{3})', r'\1.\2', line)
            vtt.append(line)
        else:
            vtt.append(line)
    return '\n'.join(vtt)

NIRA_TEMP_ROOT = os.path.join(os.path.realpath(tempfile.gettempdir()), 'nira_tv')
CACHE_DIR = os.path.join(NIRA_TEMP_ROOT, 'thumbnails')
os.makedirs(CACHE_DIR, exist_ok=True)

def extract_video_thumbnail(video_full_path, video_id, timestamp_sec=2.0, target_width=640):
    """
    Extracts a real high-resolution frame thumbnail from a video file
    and caches it as a JPEG image. Suppresses any decoding log noise.
    """
    cached_jpg = os.path.join(CACHE_DIR, f"{video_id}.jpg")
    if os.path.exists(cached_jpg) and os.path.getsize(cached_jpg) > 1000:
        return cached_jpg

    try:
        import cv2
        try:
            cv2.setLogLevel(0)
        except Exception:
            pass

        with SuppressStderr():
            cap = cv2.VideoCapture(video_full_path)
            if not cap.isOpened():
                return None

            # Determine good frame position
            fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
            frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
            duration = frame_count / fps if fps > 0 else 0

            # Seek to 2 seconds or 10% of video
            target_pos = min(timestamp_sec, max(0.5, duration * 0.1) if duration > 0 else 1.0)
            cap.set(cv2.CAP_PROP_POS_MSEC, target_pos * 1000)

            success, frame = cap.read()
            if not success:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                success, frame = cap.read()

            cap.release()

        if success and frame is not None:
            h, w = frame.shape[:2]
            target_height = int((target_width / w) * h)
            resized = cv2.resize(frame, (target_width, target_height), interpolation=cv2.INTER_AREA)
            cv2.imwrite(cached_jpg, resized, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
            return cached_jpg
    except Exception:
        pass

    return None

def find_thumbnail(file_path, video_id, root_dir):
    """
    Finds thumbnail or cover image in directory.
    Checks:
      1. Exact match image: movie.jpg, movie.png, movie.webp
      2. Directory standard covers: poster.jpg, cover.jpg, etc.
      3. Any image in the same directory
      4. Auto-extracted video frame thumbnail cached in Windows Temp (%TEMP%/nira_tv/thumbnails/)
      5. Parent directory cover
    """
    dir_path = os.path.dirname(file_path)
    base_no_ext = os.path.splitext(file_path)[0]

    # 1. Exact match image
    for ext in IMAGE_EXTENSIONS:
        candidate = base_no_ext + ext
        if os.path.exists(candidate):
            return candidate

    # 2. Directory standard covers
    cover_names = ['poster', 'cover', 'folder', 'backdrop', 'thumb', 'fanart', 'preview', 'thumbnail']
    for ext in IMAGE_EXTENSIONS:
        for name in cover_names:
            candidate = os.path.join(dir_path, name + ext)
            if os.path.exists(candidate):
                return candidate
            candidate_upper = os.path.join(dir_path, name.upper() + ext)
            if os.path.exists(candidate_upper):
                return candidate_upper

    # 3. Any image in the same directory
    if os.path.exists(dir_path) and dir_path != root_dir:
        try:
            for f in os.listdir(dir_path):
                ext = os.path.splitext(f)[1].lower()
                if ext in IMAGE_EXTENSIONS and not f.startswith('.'):
                    return os.path.join(dir_path, f)
        except Exception:
            pass

    # 4. Check if cached thumbnail exists on disk already (instant 0ms)
    cached_jpg = os.path.join(CACHE_DIR, f"{video_id}.jpg")
    if os.path.exists(cached_jpg) and os.path.getsize(cached_jpg) > 1000:
        return cached_jpg

    # 5. Parent directory cover
    parent_dir = os.path.dirname(dir_path)
    if parent_dir and parent_dir != root_dir and os.path.exists(parent_dir):
        for ext in IMAGE_EXTENSIONS:
            for name in cover_names:
                candidate = os.path.join(parent_dir, name + ext)
                if os.path.exists(candidate):
                    return candidate

    return None

def generate_svg_poster(title, is_series=False, quality="1080p HD", year="2024"):
    """
    Generates a dark Netflix/Hotstar styled SVG poster.
    """
    escaped_title = title.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
    bg_gradient_1 = "#1a1e29" if not is_series else "#1b1424"
    bg_gradient_2 = "#0a0c10"
    accent_color = "#e50914" if not is_series else "#8c52ff"
    tag_label = "TV SERIES" if is_series else "FEATURE FILM"

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="100%" height="100%">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{bg_gradient_1}" />
      <stop offset="100%" stop-color="{bg_gradient_2}" />
    </linearGradient>
    <linearGradient id="overlay" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="rgba(0,0,0,0.2)" />
      <stop offset="60%" stop-color="rgba(0,0,0,0.5)" />
      <stop offset="100%" stop-color="rgba(0,0,0,0.95)" />
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="15" result="blur" />
      <feComposite in="SourceGraphic" in2="blur" operator="over" />
    </filter>
  </defs>

  <rect width="400" height="600" fill="url(#bgGrad)" />
  <circle cx="200" cy="220" r="140" fill="{accent_color}" opacity="0.08" filter="url(#glow)" />
  <rect width="400" height="600" fill="url(#overlay)" />

  <g transform="translate(30, 40)">
    <rect width="90" height="24" rx="12" fill="{accent_color}" opacity="0.9" />
    <text x="45" y="16" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="bold" text-anchor="middle" letter-spacing="1">{tag_label}</text>
    
    <rect x="100" width="70" height="24" rx="12" fill="rgba(255,255,255,0.15)" />
    <text x="135" y="16" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="bold" text-anchor="middle">{quality}</text>
  </g>

  <g transform="translate(200, 260)">
    <circle cx="0" cy="0" r="44" fill="rgba(255,255,255,0.06)" stroke="{accent_color}" stroke-width="2" />
    <polygon points="-10,-18 20,0 -10,18" fill="#ffffff" />
  </g>

  <g transform="translate(30, 480)">
    <text x="0" y="0" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="28" font-weight="900" letter-spacing="-0.5">
      <tspan x="0" dy="0">{escaped_title[:22]}</tspan>
      {f'<tspan x="0" dy="32">{escaped_title[22:44]}</tspan>' if len(escaped_title) > 22 else ''}
    </text>
    <g transform="translate(0, 70)">
      <text x="0" y="0" fill="#9ca3af" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="13" font-weight="600">{year} • LAN Cinema Master</text>
    </g>
  </g>
</svg>"""
    return svg

class MediaLibrary:
    def __init__(self, config_path='folder.txt'):
        self.config_path = config_path
        self.root_dir = get_target_directory(config_path)
        self.videos = []
        self.movies = []
        self.series_list = []
        self.spotlights = []
        self.last_scanned = 0
        self.scan()

    def scan(self):
        """
        Recursively scans all subfolders in target directory.
        Detects Movies vs Series based on nested folders and filename structures.
        """
        self.root_dir = get_target_directory(self.config_path)
        if not os.path.exists(self.root_dir):
            try:
                os.makedirs(self.root_dir, exist_ok=True)
            except Exception as e:
                print(f"Warning: Could not create {self.root_dir}: {e}")

        all_videos = []
        folder_videos_map = {} # dir_path -> [videos]
        IGNORED_DIRS = {
            '$recycle.bin', 'system volume information', 'windows', 'program files',
            'program files (x86)', 'appdata', 'node_modules', '.git', '.gemini',
            '__pycache__', '.nira_cache', 'site-packages', 'winsxs', 'recovery'
        }

        if os.path.exists(self.root_dir):
            for root, dirs, files in os.walk(self.root_dir):
                # Filter out system and hidden directories in-place for fast scanning
                dirs[:] = [d for d in dirs if d.lower() not in IGNORED_DIRS and not d.startswith('.')]

                # Scan up to 5 levels deep: <Root>/<CategoryTag>/[Series|Movies]/<ShowName>/[Season X]/<File>
                rel_root = os.path.relpath(root, self.root_dir)
                depth = len(Path(rel_root).parts) if rel_root != '.' else 0
                if depth >= 6:
                    dirs[:] = []

                files.sort()
                for file in files:
                    ext = os.path.splitext(file)[1].lower()
                    if ext in VIDEO_EXTENSIONS:
                        full_path = os.path.join(root, file)
                        rel_path = os.path.relpath(full_path, self.root_dir)
                        video_id = generate_video_id(rel_path)
                        
                        try:
                            stat = os.stat(full_path)
                            size_bytes = stat.st_size
                            mtime = stat.st_mtime
                        except Exception:
                            size_bytes = 0
                            mtime = time.time()

                        parsed = clean_title(file)
                        
                        # Subtitles
                        base_no_ext = os.path.splitext(full_path)[0]
                        subtitles = []
                        for sub_ext in SUBTITLE_EXTENSIONS:
                            candidate = base_no_ext + sub_ext
                            if os.path.exists(candidate):
                                subtitles.append({'path': candidate, 'ext': sub_ext, 'lang': 'English'})

                        # Find cover/thumbnail (non-blocking)
                        thumb_path = find_thumbnail(full_path, video_id, self.root_dir)

                        video_tags = extract_tags(file, rel_path, parsed, len(subtitles) > 0, ext[1:].upper())

                        video_item = {
                            'id': video_id,
                            'filename': file,
                            'title': parsed['title'],
                            'rel_path': rel_path.replace('\\', '/'),
                            'full_path': full_path,
                            'dir_path': root,
                            'size': format_file_size(size_bytes),
                            'size_bytes': size_bytes,
                            'mtime': mtime,
                            'ext': ext[1:].upper(),
                            'quality': parsed['quality'],
                            'audio': parsed['audio'],
                            'year': parsed['year'],
                            'is_series': parsed['is_series'],
                            'season': parsed['season'],
                            'episode': parsed['episode'],
                            'tags': video_tags,
                            'has_custom_poster': thumb_path is not None,
                            'poster_path': thumb_path,
                            'has_subtitles': len(subtitles) > 0,
                            'subtitles': subtitles,
                            'poster_url': f"/api/poster/{video_id}",
                            'stream_url': f"/api/stream/{video_id}.mp4"
                        }

                        all_videos.append(video_item)

                        if root not in folder_videos_map:
                            folder_videos_map[root] = []
                        folder_videos_map[root].append(video_item)

        # Process Series vs Movies:
        # Hierarchy: <Root>/<CategoryTag>/[Series|Movies]/<ShowOrMovieName>/[Season X]/<VideoFile>
        meta = metadata_manager.load_metadata()
        items_overrides = meta.get("items", {})
        series_overrides = meta.get("series", {})
        custom_series_defs = meta.get("custom_series", [])

        # Apply metadata overrides to all scanned videos
        for v in all_videos:
            v['description'] = ""
            v['is_spotlight'] = False
            ov = items_overrides.get(v['id'])
            if ov:
                if ov.get('title'):
                    v['title'] = ov['title']
                if 'description' in ov:
                    v['description'] = ov['description']
                if ov.get('year'):
                    v['year'] = ov['year']
                if ov.get('tags') and isinstance(ov['tags'], list):
                    v['tags'] = ov['tags']
                if ov.get('quality'):
                    v['quality'] = ov['quality']
                if ov.get('audio'):
                    v['audio'] = ov['audio']
                if ov.get('poster_url'):
                    v['poster_url'] = ov['poster_url']
                    v['has_custom_poster'] = True
                if 'is_spotlight' in ov:
                    v['is_spotlight'] = bool(ov['is_spotlight'])
                if 'is_series' in ov and ov['is_series'] is not None:
                    v['is_series'] = bool(ov['is_series'])
                    if v['is_series']:
                        v['series_title'] = ov.get('series_title', v.get('series_title', 'Series'))
                        v['season'] = int(ov.get('season') or 1)
                        v['episode'] = int(ov.get('episode') or 1)
                        v['episode_label'] = f"S{v['season']:02d}E{v['episode']:02d}"

        series_dict = {}
        standalone_movies = []

        for dir_path, vids in folder_videos_map.items():
            rel_dir = os.path.relpath(dir_path, self.root_dir)
            parts = Path(rel_dir).parts if rel_dir != '.' else []
            folders_lower = [p.lower() for p in parts]

            # Detect if path is under a Series folder or Movies folder
            is_explicit_series = False
            is_explicit_movie = False
            series_folder_idx = -1

            for idx, f in enumerate(folders_lower):
                if f in ['series', 'tv series', 'tv shows', 'shows']:
                    is_explicit_series = True
                    series_folder_idx = idx
                    break
                elif f in ['movies', 'movie', 'films', 'cinema']:
                    is_explicit_movie = True
                    break

            for v in vids:
                fname = v['filename']
                p_clean = clean_title(fname)
                ov = items_overrides.get(v['id'])

                # Determine if item is Series or Movie
                if ov and 'is_series' in ov and ov['is_series'] is not None:
                    is_series_item = bool(ov['is_series'])
                    clean_sname = (ov.get('series_title') or v.get('series_title') or p_clean['title']).strip().title()
                    season_num = int(ov.get('season') or v.get('season') or 1)
                elif is_explicit_series:
                    # Show folder is the folder right after 'series'
                    if len(parts) > series_folder_idx + 1:
                        show_folder = parts[series_folder_idx + 1]
                    else:
                        show_folder = p_clean['title']
                    
                    series_name = re.sub(r'[\.\_\-]+', ' ', show_folder).strip()
                    clean_sname = re.sub(r'\s+', ' ', series_name).title()

                    # Check for Season folder inside the show folder (e.g. date a live/Season 1/)
                    season_num = p_clean.get('season')
                    if len(parts) >= series_folder_idx + 3:
                        season_folder_name = parts[series_folder_idx + 2]
                        s_match = re.search(r'\d+', season_folder_name)
                        if s_match:
                            season_num = int(s_match.group(0))

                    if not season_num:
                        season_num = 1

                    is_series_item = True

                elif is_explicit_movie:
                    is_series_item = False

                else:
                    # General / fallback structure:
                    is_in_subfolder = len(parts) >= 1
                    is_season_folder = is_in_subfolder and bool(re.match(r'^(season|s)\s*\d+', parts[-1], re.IGNORECASE))

                    if is_season_folder:
                        series_name = parts[-2] if len(parts) >= 2 else parts[0]
                        s_match = re.search(r'\d+', parts[-1])
                        season_num = int(s_match.group(0)) if s_match else (p_clean.get('season') or 1)
                        clean_sname = re.sub(r'[\.\_\-]+', ' ', series_name).strip().title()
                        is_series_item = True
                    elif p_clean['is_series']:
                        clean_sname = p_clean['title']
                        season_num = p_clean.get('season') or 1
                        is_series_item = True
                    elif is_in_subfolder:
                        series_name = parts[0]
                        clean_sname = re.sub(r'[\.\_\-]+', ' ', series_name).strip().title()
                        season_num = p_clean.get('season') or 1
                        is_series_item = True
                    else:
                        is_series_item = False

                if is_series_item:
                    if clean_sname not in series_dict:
                        series_poster = find_thumbnail(v['full_path'], v['id'], self.root_dir)
                        series_id = hashlib.md5(clean_sname.encode('utf-8')).hexdigest()[:10]
                        series_dict[clean_sname] = {
                            'id': series_id,
                            'title': clean_sname,
                            'description': '',
                            'type': 'series',
                            'poster_url': f"/api/poster/{v['id']}",
                            'poster_path': series_poster,
                            'episodes': [],
                            'seasons': {},
                            'year': v['year'],
                            'quality': v['quality'],
                            'tags': ['TV Series']
                        }

                    v['is_series'] = True
                    v['series_title'] = clean_sname
                    s_num = season_num or 1
                    ep_num = (ov.get('episode') if ov else None) or p_clean.get('episode') or (len(series_dict[clean_sname]['episodes']) + 1)
                    v['season'] = s_num
                    v['episode'] = ep_num
                    v['episode_label'] = f"S{s_num:02d}E{ep_num:02d}"

                    series_dict[clean_sname]['episodes'].append(v)
                    s_key = str(s_num)
                    if s_key not in series_dict[clean_sname]['seasons']:
                        series_dict[clean_sname]['seasons'][s_key] = []
                    series_dict[clean_sname]['seasons'][s_key].append(v)
                else:
                    v['is_series'] = False
                    standalone_movies.append(v)

        final_series = []
        for s_title, s_data in series_dict.items():
            s_data['total_episodes'] = len(s_data['episodes'])
            s_data['episodes'].sort(key=lambda e: (e.get('season', 1), e.get('episode', 1)))
            s_data['poster_url'] = s_data['episodes'][0]['poster_url'] if s_data['episodes'] else ""
            
            # Aggregate unique tags for series
            st_set = []
            for ep in s_data['episodes']:
                for t in ep.get('tags', []):
                    if t != 'Movie' and t not in st_set:
                        st_set.append(t)
            if 'TV Series' not in st_set:
                st_set.insert(0, 'TV Series')
            s_data['tags'] = st_set

            # Apply Series Overrides (description, custom title, poster, tags)
            s_ov = series_overrides.get(s_data['id']) or series_overrides.get(s_title) or series_overrides.get(s_data['title'])
            if s_ov:
                if s_ov.get('title'):
                    s_data['title'] = s_ov['title']
                if 'description' in s_ov:
                    s_data['description'] = s_ov['description']
                if s_ov.get('tags') and isinstance(s_ov['tags'], list):
                    s_data['tags'] = s_ov['tags']
                if s_ov.get('poster_url'):
                    s_data['poster_url'] = s_ov['poster_url']
                if s_ov.get('year'):
                    s_data['year'] = s_ov['year']

            final_series.append(s_data)

        # Spotlights (Featured items for Hero Carousel - prioritized by Admin Spotlight toggle)
        spotlights = []
        # First add admin-designated spotlights
        for m in standalone_movies:
            if m.get('is_spotlight'):
                spotlights.append({
                    'id': m['id'],
                    'type': 'movie',
                    'title': m['title'],
                    'description': m.get('description', ''),
                    'year': m['year'],
                    'quality': m['quality'],
                    'audio': m['audio'],
                    'size': m['size'],
                    'tags': m.get('tags', []),
                    'poster_url': m['poster_url'],
                    'stream_url': m['stream_url'],
                    'video': m
                })
        for s in final_series:
            s_ov = series_overrides.get(s['id']) or series_overrides.get(s['title'])
            if s_ov and s_ov.get('is_spotlight'):
                spotlights.append({
                    'id': s['id'],
                    'type': 'series',
                    'title': s['title'],
                    'description': s.get('description', ''),
                    'year': s['year'],
                    'quality': s['quality'],
                    'audio': "5.1 Surround",
                    'size': f"{s['total_episodes']} Episodes",
                    'tags': s.get('tags', []),
                    'poster_url': s['poster_url'],
                    'series': s
                })

        # Fill remaining spotlights up to 5
        for m in standalone_movies:
            if len(spotlights) >= 5:
                break
            if not any(sp['id'] == m['id'] for sp in spotlights):
                spotlights.append({
                    'id': m['id'],
                    'type': 'movie',
                    'title': m['title'],
                    'description': m.get('description', ''),
                    'year': m['year'],
                    'quality': m['quality'],
                    'audio': m['audio'],
                    'size': m['size'],
                    'tags': m.get('tags', []),
                    'poster_url': m['poster_url'],
                    'stream_url': m['stream_url'],
                    'video': m
                })
        for s in final_series:
            if len(spotlights) >= 5:
                break
            if not any(sp['id'] == s['id'] for sp in spotlights):
                spotlights.append({
                    'id': s['id'],
                    'type': 'series',
                    'title': s['title'],
                    'description': s.get('description', ''),
                    'year': s['year'],
                    'quality': s['quality'],
                    'audio': "5.1 Surround",
                    'size': f"{s['total_episodes']} Episodes",
                    'tags': s.get('tags', []),
                    'poster_url': s['poster_url'],
                    'series': s
                })

        # Fallback if both empty
        if not spotlights and all_videos:
            for v in all_videos[:5]:
                spotlights.append({
                    'id': v['id'],
                    'type': 'movie',
                    'title': v['title'],
                    'year': v['year'],
                    'quality': v['quality'],
                    'audio': v['audio'],
                    'size': v['size'],
                    'tags': v.get('tags', []),
                    'poster_url': v['poster_url'],
                    'stream_url': v['stream_url'],
                    'video': v
                })

        self.videos = all_videos
        self.movies = standalone_movies
        self.series_list = final_series
        self.spotlights = spotlights
        self.last_scanned = time.time()
        
        return self.get_catalog()

    def get_video_by_id(self, video_id):
        for v in self.videos:
            if v['id'] == video_id:
                return v
        return None

    def get_all_tags(self):
        """Collects all unique tags with usage frequency for UI filter chips."""
        tag_counts = {}
        for v in self.videos:
            for t in v.get('tags', []):
                tag_counts[t] = tag_counts.get(t, 0) + 1
        
        # Sort by frequency, keeping key top categories
        sorted_tags = sorted(tag_counts.items(), key=lambda x: (-x[1], x[0]))
        return [{'name': t[0], 'count': t[1]} for t in sorted_tags]

    def _slim_video(self, v):
        """Returns a slim version of a video dict — strips heavy server-side-only fields."""
        return {
            'id': v['id'],
            'title': v['title'],
            'description': v.get('description', ''),
            'is_spotlight': v.get('is_spotlight', False),
            'filename': v['filename'],
            'rel_path': v['rel_path'],
            'size': v['size'],
            'ext': v['ext'],
            'quality': v['quality'],
            'audio': v['audio'],
            'year': v['year'],
            'is_series': v.get('is_series', False),
            'season': v.get('season'),
            'episode': v.get('episode'),
            'episode_label': v.get('episode_label'),
            'series_title': v.get('series_title'),
            'tags': v.get('tags', []),
            'has_custom_poster': v.get('has_custom_poster', False),
            'has_subtitles': v.get('has_subtitles', False),
            'poster_url': v['poster_url'],
            'stream_url': v['stream_url'],
        }

    def get_catalog(self):
        slim_movies = [self._slim_video(v) for v in self.movies]
        slim_all = [self._slim_video(v) for v in self.videos]

        # Showcase items resolution (curated Movies & Series for clean Home page display)
        raw_showcase = metadata_manager.get_showcase()
        showcase_resolved = []
        showcase_movies = []
        showcase_series = []

        for item in raw_showcase:
            item_copy = dict(item)
            item_type = item_copy.get('type', 'movie')
            slug = item_copy.get('slug') or metadata_manager.slugify(item_copy.get('title', 'media'))
            item_copy['slug'] = slug

            if item_type == 'movie':
                v_id = item_copy.get('video_id')
                v_obj = self.get_video_by_id(v_id) if v_id else None
                if v_obj:
                    item_copy['video'] = self._slim_video(v_obj)
                    if not item_copy.get('poster_url'):
                        item_copy['poster_url'] = v_obj['poster_url']
                    item_copy['quality'] = v_obj.get('quality', '1080p')
                    item_copy['size'] = v_obj.get('size', '')
                    item_copy['stream_url'] = v_obj['stream_url']
                else:
                    item_copy['quality'] = '1080p'
                    item_copy['size'] = ''
                    item_copy['stream_url'] = f"/api/stream/{v_id}.mp4" if v_id else ""
                    if not item_copy.get('poster_url'):
                        item_copy['poster_url'] = f"/api/poster/{v_id}" if v_id else ""
                item_copy['watch_url'] = f"/{slug}"
                showcase_movies.append(item_copy)
                showcase_resolved.append(item_copy)
            elif item_type == 'series':
                seasons = item_copy.get('seasons', {})
                resolved_seasons = {}
                resolved_episodes = []
                for s_num, eps in seasons.items():
                    resolved_seasons[str(s_num)] = []
                    for ep in eps:
                        ep_copy = dict(ep)
                        ep_vid = ep_copy.get('video_id')
                        v_obj = self.get_video_by_id(ep_vid) if ep_vid else None
                        if v_obj:
                            ep_copy['stream_url'] = v_obj['stream_url']
                            ep_copy['poster_url'] = v_obj['poster_url']
                            ep_copy['quality'] = v_obj.get('quality', '1080p')
                            ep_copy['size'] = v_obj.get('size', '')
                        else:
                            ep_copy['stream_url'] = f"/api/stream/{ep_vid}.mp4" if ep_vid else ""
                            ep_copy['poster_url'] = f"/api/poster/{ep_vid}" if ep_vid else item_copy.get('poster_url', '')
                            ep_copy['quality'] = '1080p'
                            ep_copy['size'] = ''
                        ep_num = ep_copy.get('episode', 1)
                        ep_copy['watch_url'] = f"/{slug}/{ep_num}"
                        resolved_seasons[str(s_num)].append(ep_copy)
                        resolved_episodes.append(ep_copy)
                item_copy['seasons'] = resolved_seasons
                item_copy['episodes'] = resolved_episodes
                item_copy['total_episodes'] = len(resolved_episodes)
                item_copy['watch_url'] = f"/{slug}/1"
                if not item_copy.get('poster_url') and resolved_episodes:
                    item_copy['poster_url'] = resolved_episodes[0].get('poster_url', '')
                showcase_series.append(item_copy)
                showcase_resolved.append(item_copy)

        slim_series = []
        for s in self.series_list:
            slim_episodes = [self._slim_video(ep) for ep in s.get('episodes', [])]
            slim_seasons = {k: [self._slim_video(ep) for ep in eps] for k, eps in s.get('seasons', {}).items()}
            slim_series.append({
                'id': s['id'],
                'title': s['title'],
                'description': s.get('description', ''),
                'type': 'series',
                'year': s['year'],
                'quality': s['quality'],
                'tags': s.get('tags', []),
                'poster_url': s['poster_url'],
                'total_episodes': s['total_episodes'],
                'episodes': slim_episodes,
                'seasons': slim_seasons,
            })

        # Spotlights prioritize showcase items
        slim_spotlights = []
        if showcase_resolved:
            for it in showcase_resolved[:5]:
                slim_spotlights.append({
                    'id': it['id'],
                    'type': it['type'],
                    'title': it['title'],
                    'description': it.get('description', ''),
                    'year': it.get('year', '2026'),
                    'quality': it.get('quality', '1080p FHD'),
                    'audio': '5.1 Surround',
                    'size': it.get('size', ''),
                    'tags': it.get('tags', []),
                    'poster_url': it.get('poster_url', ''),
                    'watch_url': it.get('watch_url', f"/{it['slug']}"),
                    'video': it.get('video')
                })
        else:
            for sp in self.spotlights:
                entry = {
                    'id': sp['id'],
                    'type': sp['type'],
                    'title': sp['title'],
                    'description': sp.get('description', ''),
                    'year': sp['year'],
                    'quality': sp['quality'],
                    'audio': sp.get('audio', ''),
                    'size': sp.get('size', ''),
                    'tags': sp.get('tags', []),
                    'poster_url': sp['poster_url'],
                }
                if sp.get('video'):
                    entry['video'] = self._slim_video(sp['video'])
                if sp.get('series'):
                    s = sp['series']
                    entry['series'] = {
                        'id': s['id'],
                        'title': s['title'],
                        'description': s.get('description', ''),
                        'type': 'series',
                        'year': s['year'],
                        'quality': s['quality'],
                        'tags': s.get('tags', []),
                        'poster_url': s['poster_url'],
                        'total_episodes': s['total_episodes'],
                        'episodes': [self._slim_video(ep) for ep in s.get('episodes', [])],
                        'seasons': {k: [self._slim_video(ep) for ep in eps] for k, eps in s.get('seasons', {}).items()},
                    }
                slim_spotlights.append(entry)

        return {
            'target_dir': self.root_dir,
            'total_count': len(self.videos),
            'movies_count': len(self.movies),
            'series_count': len(self.series_list),
            'last_scanned': self.last_scanned,
            'showcase': showcase_resolved,
            'showcase_movies': showcase_movies,
            'showcase_series': showcase_series,
            'spotlights': slim_spotlights,
            'movies': slim_movies,
            'series': slim_series,
            'all_videos': slim_all,
            'all_tags': self.get_all_tags(),
            'site_settings': metadata_manager.get_site_settings(),
        }
