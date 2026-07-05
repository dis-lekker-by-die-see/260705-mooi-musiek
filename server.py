from flask import Flask, request, jsonify, send_from_directory
import yt_dlp
import os
import re
import json
import socket
import subprocess
import uuid
from datetime import datetime

app = Flask(__name__, static_folder="static")

LIBRARY_FILENAME = "library.json"
EXTENSIONS = {".mp4", ".webm", ".mkv", ".mov", ".m4a", ".mp3", ".opus", ".ogg", ".wav"}
UID_PREFIX_RE = re.compile(r"^[0-9a-f]{8}_")

MEDIA_DIR = None


def extract_video_id(url: str) -> str | None:
    """Extract YouTube video ID from various URL formats."""
    patterns = [
        r"(?:v=|/v/|youtu\.be/)([a-zA-Z0-9_-]{11})",
        r"(?:embed/)([a-zA-Z0-9_-]{11})",
        r"(?:shorts/)([a-zA-Z0-9_-]{11})",
    ]
    for pattern in patterns:
        match = re.search(pattern, url)
        if match:
            return match.group(1)
    return None


def default_display_name(filename: str) -> str:
    name = os.path.splitext(filename)[0]
    return UID_PREFIX_RE.sub("", name)


def library_path(media_dir: str) -> str:
    return os.path.join(media_dir, LIBRARY_FILENAME)


def save_library(media_dir: str, lib: dict) -> None:
    with open(library_path(media_dir), "w") as f:
        json.dump(lib, f, indent=2)


def load_or_create_library(media_dir: str) -> dict:
    """Load library.json, creating it and seeding it from disk if missing."""
    path = library_path(media_dir)
    if os.path.exists(path):
        with open(path) as f:
            lib = json.load(f)
    else:
        lib = {"files": {}, "playlists": {}}

    changed = not os.path.exists(path)
    for fname in sorted(os.listdir(media_dir)):
        ext = os.path.splitext(fname)[1].lower()
        if ext not in EXTENSIONS:
            continue
        if fname not in lib["files"]:
            fpath = os.path.join(media_dir, fname)
            mtime = os.path.getmtime(fpath)
            lib["files"][fname] = {
                "displayName": default_display_name(fname),
                "addedAt": datetime.fromtimestamp(mtime).isoformat(),
            }
            changed = True

    if changed:
        save_library(media_dir, lib)
    return lib


def require_media_dir():
    if not MEDIA_DIR:
        return jsonify({"error": "No library folder selected"}), 400
    return None


def pick_folder_dialog() -> str | None:
    """Open a native macOS folder picker via AppleScript. Returns None if cancelled."""
    script = 'POSIX path of (choose folder with prompt "Select your library folder")'
    result = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
    if result.returncode != 0:
        return None
    return result.stdout.strip()


@app.route("/")
def index():
    return send_from_directory("static", "index.html")


# ============ LIBRARY FOLDER ============

@app.route("/api/media-dir", methods=["GET"])
def get_media_dir():
    return jsonify({"path": MEDIA_DIR})


@app.route("/api/media-dir/pick", methods=["POST"])
def pick_media_dir():
    global MEDIA_DIR
    path = pick_folder_dialog()
    if not path:
        return jsonify({"error": "No folder selected"}), 400
    if not os.path.isdir(path):
        return jsonify({"error": "Not a valid directory"}), 400
    MEDIA_DIR = path
    load_or_create_library(MEDIA_DIR)
    return jsonify({"path": MEDIA_DIR})


# ============ LIBRARY ============

@app.route("/api/library", methods=["GET"])
def get_library():
    err = require_media_dir()
    if err:
        return err
    lib = load_or_create_library(MEDIA_DIR)

    items = []
    for fname, meta in lib["files"].items():
        fpath = os.path.join(MEDIA_DIR, fname)
        if not os.path.isfile(fpath):
            continue
        items.append({
            "filename": fname,
            "displayName": meta.get("displayName", fname),
            "addedAt": meta.get("addedAt"),
            "size": os.path.getsize(fpath),
        })

    sort = request.args.get("sort", "alpha")
    if sort == "added":
        items.sort(key=lambda i: i["addedAt"] or "", reverse=True)
    else:
        items.sort(key=lambda i: i["displayName"].lower())

    return jsonify({"files": items, "playlists": lib["playlists"]})


@app.route("/api/library/files/<path:filename>", methods=["PATCH"])
def rename_file(filename):
    err = require_media_dir()
    if err:
        return err
    data = request.get_json()
    display_name = (data.get("displayName") or "").strip()
    if not display_name:
        return jsonify({"error": "displayName required"}), 400

    lib = load_or_create_library(MEDIA_DIR)
    if filename not in lib["files"]:
        return jsonify({"error": "File not found in library"}), 404

    lib["files"][filename]["displayName"] = display_name
    save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


@app.route("/api/library/files/<path:filename>", methods=["DELETE"])
def delete_file(filename):
    err = require_media_dir()
    if err:
        return err

    lib = load_or_create_library(MEDIA_DIR)
    if filename not in lib["files"]:
        return jsonify({"error": "File not found in library"}), 404

    fpath = os.path.join(MEDIA_DIR, filename)
    if os.path.isfile(fpath):
        os.remove(fpath)

    del lib["files"][filename]
    for tracks in lib["playlists"].values():
        if filename in tracks:
            tracks.remove(filename)

    save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


@app.route("/media/<path:filename>")
def media(filename):
    return send_from_directory(MEDIA_DIR, filename)


# ============ PLAYLISTS ============

@app.route("/api/playlists", methods=["POST"])
def create_playlist():
    err = require_media_dir()
    if err:
        return err
    data = request.get_json()
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "name required"}), 400

    lib = load_or_create_library(MEDIA_DIR)
    if name in lib["playlists"]:
        return jsonify({"error": "A playlist with that name already exists"}), 400

    lib["playlists"][name] = []
    save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True, "name": name})


@app.route("/api/playlists/<name>", methods=["DELETE"])
def delete_playlist(name):
    err = require_media_dir()
    if err:
        return err
    lib = load_or_create_library(MEDIA_DIR)
    if name not in lib["playlists"]:
        return jsonify({"error": "Playlist not found"}), 404
    del lib["playlists"][name]
    save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


@app.route("/api/playlists/<name>/tracks", methods=["POST"])
def add_playlist_track(name):
    err = require_media_dir()
    if err:
        return err
    data = request.get_json()
    filename = data.get("filename")
    lib = load_or_create_library(MEDIA_DIR)
    if name not in lib["playlists"]:
        return jsonify({"error": "Playlist not found"}), 404
    if filename not in lib["files"]:
        return jsonify({"error": "File not found in library"}), 404
    if filename not in lib["playlists"][name]:
        lib["playlists"][name].append(filename)
        save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


@app.route("/api/playlists/<name>/tracks/<path:filename>", methods=["DELETE"])
def remove_playlist_track(name, filename):
    err = require_media_dir()
    if err:
        return err
    lib = load_or_create_library(MEDIA_DIR)
    if name not in lib["playlists"]:
        return jsonify({"error": "Playlist not found"}), 404
    if filename in lib["playlists"][name]:
        lib["playlists"][name].remove(filename)
        save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


@app.route("/api/playlists/<name>/reorder", methods=["POST"])
def reorder_playlist(name):
    err = require_media_dir()
    if err:
        return err
    data = request.get_json()
    order = data.get("order")
    lib = load_or_create_library(MEDIA_DIR)
    if name not in lib["playlists"]:
        return jsonify({"error": "Playlist not found"}), 404
    current = set(lib["playlists"][name])
    if set(order) != current:
        return jsonify({"error": "Order must contain exactly the existing tracks"}), 400
    lib["playlists"][name] = order
    save_library(MEDIA_DIR, lib)
    return jsonify({"ok": True})


# ============ DOWNLOADER ============

@app.route("/api/info", methods=["POST"])
def video_info():
    """Fetch available formats for a YouTube video."""
    data = request.get_json()
    url = data.get("url", "").strip()

    if not url:
        return jsonify({"error": "No URL provided"}), 400

    video_id = extract_video_id(url)
    if not video_id:
        return jsonify({"error": "Invalid YouTube URL"}), 400

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)

        formats = []
        seen = set()

        for f in info.get("formats", []):
            ext = f.get("ext", "")
            vcodec = f.get("vcodec", "none")
            acodec = f.get("acodec", "none")
            height = f.get("height")
            format_id = f.get("format_id", "")
            filesize = f.get("filesize") or f.get("filesize_approx")

            has_video = vcodec != "none"
            has_audio = acodec != "none"

            if has_video and has_audio:
                label = f"{height}p {ext} (video+audio)"
            elif has_video:
                label = f"{height}p {ext} (video only)"
            elif has_audio:
                abr = f.get("abr", "")
                label = f"Audio {abr}kbps {ext}"
            else:
                continue

            dedup_key = label
            if dedup_key in seen:
                continue
            seen.add(dedup_key)

            formats.append({
                "format_id": format_id,
                "label": label,
                "ext": ext,
                "has_video": has_video,
                "has_audio": has_audio,
                "height": height,
                "filesize": filesize,
            })

        def sort_fn(f):
            if f["has_video"] and f["has_audio"]:
                return (0, -(f["height"] or 0))
            elif f["has_video"]:
                return (1, -(f["height"] or 0))
            else:
                return (2, 0)

        formats.sort(key=sort_fn)

        return jsonify({
            "title": info.get("title", ""),
            "video_id": video_id,
            "thumbnail": info.get("thumbnail", ""),
            "duration": info.get("duration", 0),
            "formats": formats,
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/download", methods=["POST"])
def download_video():
    """Download a video straight into the library folder and register it."""
    err = require_media_dir()
    if err:
        return err

    data = request.get_json()
    url = data.get("url", "").strip()
    format_id = data.get("format_id", "").strip()

    if not url or not format_id:
        return jsonify({"error": "Missing url or format_id"}), 400

    uid = uuid.uuid4().hex[:8]
    output_template = os.path.join(MEDIA_DIR, f"{uid}_%(title)s.%(ext)s")

    ydl_opts = {
        "format": format_id,
        "outtmpl": output_template,
        "quiet": True,
        "no_warnings": True,
        "merge_output_format": "mp4",
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
            filename = ydl.prepare_filename(info)

        if not os.path.exists(filename):
            base = os.path.splitext(filename)[0]
            for ext in [".mp4", ".webm", ".mkv", ".m4a", ".mp3", ".opus"]:
                candidate = base + ext
                if os.path.exists(candidate):
                    filename = candidate
                    break

        if not os.path.exists(filename):
            return jsonify({"error": "Download failed — file not found"}), 500

        clean_name = os.path.basename(filename).replace("/", "_").replace("\\", "_")

        lib = load_or_create_library(MEDIA_DIR)
        lib["files"][clean_name] = {
            "displayName": info.get("title") or default_display_name(clean_name),
            "addedAt": datetime.now().isoformat(),
        }
        save_library(MEDIA_DIR, lib)

        return jsonify({"ok": True, "filename": clean_name})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


def find_free_port(start=5000, end=5100):
    for port in range(start, end):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("localhost", port)) != 0:
                return port
    raise RuntimeError(f"No free port found in range {start}-{end}")


if __name__ == "__main__":
    port = find_free_port()
    print(f" * Starting on http://localhost:{port}")
    app.run(debug=True, port=port)
