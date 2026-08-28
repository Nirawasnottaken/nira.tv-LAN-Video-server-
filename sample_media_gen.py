import os
import urllib.request

SAMPLE_MEDIA_STRUCTURE = {
    "Movies": [
        ("Inception.2010.1080p.BluRay.x264.mp4", "A thief who steals corporate secrets through the use of dream-sharing technology is given the inverse task of planting an idea."),
        ("Interstellar.2014.2160p.4K.HDR.mp4", "When Earth becomes uninhabitable in the future, a farmer and ex-NASA pilot is tasked to pilot a spacecraft along with a team of researchers."),
        ("The.Dark.Knight.2008.1080p.Remux.mp4", "When the menace known as the Joker wreaks havoc and chaos on the people of Gotham, Batman must accept one of the greatest psychological and physical tests."),
    ],
    "TV Shows": [
        ("Breaking.Bad.S01E01.Pilot.720p.HDTV.mp4", "A chemistry teacher diagnosed with inoperable lung cancer turns to manufacturing and selling methamphetamine with a former student."),
        ("Breaking.Bad.S01E02.Cat's.in.the.Bag.720p.mp4", "Walt and Jesse attempt to dispose of the two bodies in the RV, which becomes increasingly complicated."),
        ("Stranger.Things.S01E01.1080p.NF.WEBRip.mp4", "On his way home from a friend's house, young Will sees something terrifying. Nearby, a sinister secret lurks in the depths of a government lab."),
    ],
    "Sci-Fi & Action": [
        ("Dune.Part.Two.2024.IMAX.2160p.UHD.mp4", "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family."),
        ("Cyberpunk.Edgerunners.S01E01.1080p.mp4", "A street kid trying to survive in a technology and body modification-obsessed city of the future."),
    ],
    "Documentaries": [
        ("Planet.Earth.III.2023.2160p.UHD.mp4", "Journey to the far reaches of our planet, uncovering the astonishing strategies animals use to survive."),
    ]
}

# A lightweight open-source Creative Commons test video (Big Buck Bunny 5s snippet)
SAMPLE_VIDEO_URLS = [
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyBlazes.mp4"
]

SAMPLE_SRT = """1
00:00:01,000 --> 00:00:04,500
Welcome to Nira.tv - Your Local LAN Video Streaming Platform!

2
00:00:05,000 --> 00:00:09,000
Streaming high quality video smoothly across all your devices.

3
00:00:09,500 --> 00:00:14,000
Enjoy the cinematic Netflix & Hotstar experience right in your browser.
"""

def setup_sample_media(base_dir="./media"):
    """
    Downloads and sets up sample media so the user has immediate playable videos.
    """
    print(f"Setting up sample media in '{base_dir}'...")
    os.makedirs(base_dir, exist_ok=True)
    
    # Download a small real playable video buffer
    sample_video_bytes = None
    for url in SAMPLE_VIDEO_URLS:
        try:
            print(f"Fetching sample video clip from {url}...")
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, timeout=10) as resp:
                sample_video_bytes = resp.read()
                if len(sample_video_bytes) > 10000:
                    print(f"Sample clip downloaded successfully ({len(sample_video_bytes) / 1024 / 1024:.2f} MB).")
                    break
        except Exception as e:
            print(f"Could not download from {url}: {e}")

    # Fallback minimal MP4 header if offline
    if not sample_video_bytes:
        print("Using lightweight standalone video placeholder...")
        # Fallback dummy bytes
        sample_video_bytes = b'\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00isommp42\x00\x00\x00\x08free' + b'\x00' * 50000

    idx = 0
    for category, items in SAMPLE_MEDIA_STRUCTURE.items():
        cat_dir = os.path.join(base_dir, category)
        os.makedirs(cat_dir, exist_ok=True)
        
        for filename, synopsis in items:
            filepath = os.path.join(cat_dir, filename)
            if not os.path.exists(filepath):
                with open(filepath, 'wb') as f:
                    f.write(sample_video_bytes)
                print(f"Created video: {filepath}")

            # Create sample subtitle file for first item
            if idx == 0:
                srt_path = os.path.splitext(filepath)[0] + ".srt"
                if not os.path.exists(srt_path):
                    with open(srt_path, 'w', encoding='utf-8') as f:
                        f.write(SAMPLE_SRT)
                    print(f"Created subtitles: {srt_path}")
            idx += 1

    print("\nSample media setup complete! All folders and videos are ready.")

if __name__ == '__main__':
    setup_sample_media()
