import os
import re
import time
import json
import logging
import threading

logger = logging.getLogger("NiraMetadata")

METADATA_FILE = os.path.abspath(os.path.join(os.path.dirname(__file__), "metadata_overrides.json"))
_lock = threading.RLock()

DEFAULT_SITE_SETTINGS = {
    "site_title": "NIRA.TV",
    "site_tagline": "Netflix & Hotstar Style LAN Video Streaming",
    "site_description": "Personal cinematic LAN streaming server with universal format playback and YouTube-style controls.",
    "admin_pin": "1234",
    "require_admin_pin": False
}

def load_metadata():
    """Safely loads metadata overrides from disk or returns default structure."""
    with _lock:
        if not os.path.exists(METADATA_FILE):
            default_data = {
                "site_settings": DEFAULT_SITE_SETTINGS.copy(),
                "items": {},
                "series": {},
                "custom_series": [],
                "showcase": []
            }
            save_metadata_unlocked(default_data)
            return default_data

        try:
            with open(METADATA_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if "site_settings" not in data:
                data["site_settings"] = DEFAULT_SITE_SETTINGS.copy()
            if "items" not in data:
                data["items"] = {}
            if "series" not in data:
                data["series"] = {}
            if "custom_series" not in data:
                data["custom_series"] = []
            if "showcase" not in data:
                data["showcase"] = []
            return data
        except Exception as e:
            logger.error(f"Error loading {METADATA_FILE}: {e}")
            return {
                "site_settings": DEFAULT_SITE_SETTINGS.copy(),
                "items": {},
                "series": {},
                "custom_series": [],
                "showcase": []
            }

def save_metadata_unlocked(data):
    """Writes metadata atomically."""
    tmp_path = f"{METADATA_FILE}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        if os.path.exists(METADATA_FILE):
            os.replace(tmp_path, METADATA_FILE)
        else:
            os.rename(tmp_path, METADATA_FILE)
        return True
    except Exception as e:
        logger.error(f"Failed to save metadata: {e}")
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass
        return False

def save_metadata(data):
    with _lock:
        return save_metadata_unlocked(data)

def get_site_settings():
    meta = load_metadata()
    settings = DEFAULT_SITE_SETTINGS.copy()
    settings.update(meta.get("site_settings", {}))
    return settings

def update_site_settings(new_settings):
    with _lock:
        data = load_metadata()
        data["site_settings"].update(new_settings)
        save_metadata_unlocked(data)
        return data["site_settings"]

def get_item_override(video_id):
    meta = load_metadata()
    return meta.get("items", {}).get(video_id)

def update_item_metadata(video_id, updates):
    """Updates overrides for a video item (title, description, tags, year, season, episode, etc.)."""
    with _lock:
        data = load_metadata()
        if "items" not in data:
            data["items"] = {}
        if video_id not in data["items"]:
            data["items"][video_id] = {}
        
        for k, v in updates.items():
            if v is not None:
                data["items"][video_id][k] = v
            elif k in data["items"][video_id]:
                del data["items"][video_id][k]

        save_metadata_unlocked(data)
        return data["items"][video_id]

def update_series_metadata(series_id, updates):
    """Updates overrides for a TV series (title, description, tags, year, poster_url)."""
    with _lock:
        data = load_metadata()
        if "series" not in data:
            data["series"] = {}
        if series_id not in data["series"]:
            data["series"][series_id] = {}

        for k, v in updates.items():
            if v is not None:
                data["series"][series_id][k] = v

        save_metadata_unlocked(data)
        return data["series"][series_id]

def create_or_update_custom_series(series_id, title, description="", tags=None, poster_url=""):
    """Creates a custom series or franchise collection."""
    with _lock:
        data = load_metadata()
        if "custom_series" not in data:
            data["custom_series"] = []

        found = None
        for s in data["custom_series"]:
            if s.get("id") == series_id:
                found = s
                break

        if found:
            found["title"] = title
            found["description"] = description
            if tags is not None:
                found["tags"] = tags
            if poster_url:
                found["poster_url"] = poster_url
        else:
            found = {
                "id": series_id,
                "title": title,
                "description": description,
                "tags": tags or ["Collection"],
                "poster_url": poster_url,
                "seasons": {}
            }
            data["custom_series"].append(found)

        save_metadata_unlocked(data)
        return found

def assign_video_to_series(video_id, series_title, season_num=1, episode_num=1, ep_title=None):
    """Assigns a standalone movie or episode to a series with specific season and episode numbers."""
    with _lock:
        data = load_metadata()
        if "items" not in data:
            data["items"] = {}
        if video_id not in data["items"]:
            data["items"][video_id] = {}

        data["items"][video_id]["is_series"] = True
        data["items"][video_id]["series_title"] = series_title
        data["items"][video_id]["season"] = int(season_num)
        data["items"][video_id]["episode"] = int(episode_num)
        if ep_title:
            data["items"][video_id]["title"] = ep_title

        save_metadata_unlocked(data)
        return data["items"][video_id]

def remove_video_from_series(video_id):
    """Detaches an episode from a series back into a standalone movie."""
    with _lock:
        data = load_metadata()
        if "items" not in data:
            data["items"] = {}
        if video_id not in data["items"]:
            data["items"][video_id] = {}

        data["items"][video_id]["is_series"] = False
        data["items"][video_id]["series_title"] = ""
        data["items"][video_id]["season"] = None
        data["items"][video_id]["episode"] = None

        save_metadata_unlocked(data)
        return data["items"][video_id]

def slugify(text):
    """Converts a title or name into a clean, URL-safe slug."""
    text = (text or "").strip().lower()
    text = re.sub(r'[^a-z0-9]+', '-', text)
    return text.strip('-') or 'media'

def get_showcase():
    """Returns all showcase items published for the home page display."""
    data = load_metadata()
    return data.get("showcase", [])

def get_showcase_item(identifier):
    """Finds a showcase item by either its unique id or its URL slug (case-insensitive)."""
    if not identifier:
        return None
    ident = str(identifier).strip().lower()
    items = get_showcase()
    for item in items:
        if str(item.get("id", "")).lower() == ident or str(item.get("slug", "")).lower() == ident:
            return item
    return None

def save_showcase_movie(title, slug=None, video_id="", description="", year="", poster_url="", tags=None, item_id=None):
    """Creates or updates a showcase movie."""
    with _lock:
        data = load_metadata()
        if "showcase" not in data:
            data["showcase"] = []

        now = time.time()
        final_slug = slugify(slug or title)
        final_id = item_id or f"movie_{int(now * 1000)}"

        # Check if updating existing item
        existing = None
        for it in data["showcase"]:
            if it.get("id") == final_id or it.get("slug") == final_slug:
                existing = it
                break

        if existing:
            existing.update({
                "title": title.strip(),
                "slug": final_slug,
                "type": "movie",
                "video_id": video_id,
                "description": description.strip(),
                "year": str(year).strip(),
                "poster_url": poster_url.strip(),
                "tags": tags if tags is not None else existing.get("tags", ["Movie"]),
                "updated_at": now
            })
            item_record = existing
        else:
            item_record = {
                "id": final_id,
                "slug": final_slug,
                "type": "movie",
                "title": title.strip(),
                "video_id": video_id,
                "description": description.strip(),
                "year": str(year).strip(),
                "poster_url": poster_url.strip(),
                "tags": tags if tags is not None else ["Movie"],
                "created_at": now,
                "updated_at": now
            }
            data["showcase"].append(item_record)

        save_metadata_unlocked(data)
        return item_record

def save_showcase_series(title, slug=None, seasons_data=None, description="", year="", poster_url="", tags=None, item_id=None):
    """
    Creates or updates a showcase series.
    seasons_data: dict of season strings to episode lists, e.g.
    {
      "1": [
        {"episode": 1, "title": "Episode 1", "video_id": "fd9d2c5ade4b"},
        {"episode": 2, "title": "Episode 2", "video_id": "32f7d10358ae"}
      ]
    }
    """
    with _lock:
        data = load_metadata()
        if "showcase" not in data:
            data["showcase"] = []

        now = time.time()
        final_slug = slugify(slug or title)
        final_id = item_id or f"series_{int(now * 1000)}"
        seasons = seasons_data or {"1": []}

        # Calculate total episodes
        total_episodes = sum(len(eps) for eps in seasons.values())

        existing = None
        for it in data["showcase"]:
            if it.get("id") == final_id or it.get("slug") == final_slug:
                existing = it
                break

        if existing:
            existing.update({
                "title": title.strip(),
                "slug": final_slug,
                "type": "series",
                "description": description.strip(),
                "year": str(year).strip(),
                "poster_url": poster_url.strip(),
                "seasons": seasons,
                "total_episodes": total_episodes,
                "tags": tags if tags is not None else existing.get("tags", ["TV Series"]),
                "updated_at": now
            })
            item_record = existing
        else:
            item_record = {
                "id": final_id,
                "slug": final_slug,
                "type": "series",
                "title": title.strip(),
                "description": description.strip(),
                "year": str(year).strip(),
                "poster_url": poster_url.strip(),
                "seasons": seasons,
                "total_episodes": total_episodes,
                "tags": tags if tags is not None else ["TV Series"],
                "created_at": now,
                "updated_at": now
            }
            data["showcase"].append(item_record)

        save_metadata_unlocked(data)
        return item_record

def delete_showcase_item(identifier):
    """Deletes an item from the showcase by its id or slug."""
    with _lock:
        data = load_metadata()
        if "showcase" not in data:
            return False

        ident = str(identifier).strip().lower()
        orig_len = len(data["showcase"])
        data["showcase"] = [
            it for it in data["showcase"]
            if str(it.get("id", "")).lower() != ident and str(it.get("slug", "")).lower() != ident
        ]

        if len(data["showcase"]) != orig_len:
            save_metadata_unlocked(data)
            return True
        return False

