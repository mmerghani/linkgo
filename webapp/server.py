"""Linkgo — a small local web front-end for spotDL and yt-dlp.

Routes a pasted link to the right downloader:
  * open.spotify.com/...  -> spotDL (tags, cover art, lyrics)
  * anything else         -> yt-dlp  (YouTube, TikTok, Instagram, SoundCloud, ...)

Downloads land directly in ~/Music as Title.ext; rows can be renamed in place.
Binds to 127.0.0.1 only: this is a personal tool for one machine.
"""

from __future__ import annotations

import asyncio
import atexit
import base64
import hashlib
import hmac
import http.client
import json
import logging
import mimetypes
import os
import queue
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

import uvicorn
import yaml
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:  # mutagen is a spotDL dependency, but never let the app die without it
    from mutagen import File as MutagenFile
    from mutagen.id3 import APIC, ID3, TALB, TDRC, TIT2, TPE1, TRCK
    from mutagen.mp4 import MP4, MP4Cover
except Exception:  # pragma: no cover
    MutagenFile = None
    ID3 = TIT2 = MP4 = APIC = TALB = TPE1 = TDRC = TRCK = MP4Cover = None

HERE = Path(__file__).resolve().parent
# Safari and Chrome only accept a manifest served as JSON, and Python's
# mimetypes table does not know .webmanifest out of the box.
mimetypes.add_type("application/manifest+json", ".webmanifest")

MUSIC_ROOT = Path.home() / "Music"
IMPORT_ROOT = Path.home() / "Downloads"
# Pictures are not tracks, so Images mode keeps them out of the library folder.
IMAGES_ROOT = Path.home() / "Pictures" / "Linkgo"
AUDIO_EXT = {".mp3", ".m4a", ".flac", ".ogg", ".opus", ".wav", ".aac", ".aiff"}
VIDEO_EXT = {".mp4", ".webm", ".mkv", ".mov", ".m4v"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif", ".avif"}
MEDIA_EXT = AUDIO_EXT | VIDEO_EXT
SCAN_LIMIT = 5000

SPOTIFY_RE = re.compile(r"open\.spotify\.com/(?:intl-[a-z-]+/)?(track|album|playlist|artist)/", re.I)
# A TikTok photo post (a slideshow) is only ever served as its sound: yt-dlp's
# TikTok extractor knows "/video/" and not "/photo/", but the same id at the
# embed address is read, and that is where the post's music track comes from.
TIKTOK_PHOTO_RE = re.compile(
    r"^https?://(?:www\.|m\.)?tiktok\.com/(?:@[\w.\-]+/)?photo/(?P<id>\d+)", re.I
)
# The share sheet hands out a short link rather than the post's own address:
# tiktok.com/t/<code>, vm.tiktok.com/<code> or vt.tiktok.com/<code>. The code says
# nothing about what it opens, so it has to be followed to find out.
TIKTOK_SHORT_RE = re.compile(
    r"^https?://(?:(?:www\.)?tiktok\.com/t/|(?:vm|vt)\.tiktok\.com/)[A-Za-z0-9_\-]+", re.I
)
# Asking as a link-preview bot is what makes TikTok answer with a bare redirect.
TIKTOK_SHORT_UA = "facebookexternalhit/1.1"
PCT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)%")
RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
BAD_NAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
app = FastAPI(title="Linkgo", docs_url=None, redoc_url=None)

# The only place the UI build number is written. The page and its asset URLs are
# filled in from this value when index.html is served, so they cannot drift.
UI_VERSION = "130"


# --------------------------------------------------------------------------- #
# library
# --------------------------------------------------------------------------- #

_cache: Dict[str, dict] = {}
_cache_lock = threading.Lock()
_scan_lock = threading.Lock()
SETTINGS_PATH = Path.home() / "Library" / "Application Support" / "Linkgo" / "settings.json"
COOKIES_FILE = SETTINGS_PATH.parent / "cookies.txt"
COVER_CACHE = Path.home() / "Library" / "Application Support" / "Linkgo" / "covers"
COVER_LOCK = threading.Lock()

# The state before the most recent tag edit, so one click can put it back.
UNDO_LOCK = threading.Lock()
LAST_EDIT: Optional[dict] = None


def _first_tag(media, keys) -> Optional[str]:
    for key in keys:
        try:
            value = media.get(key)
        except Exception:
            value = None
        if not value:
            continue
        if isinstance(value, list):
            value = value[0]
        text = str(value).strip()
        if text:
            return text
    return None


def _read_tags(path: Path) -> dict:
    info = {
        "title": None,
        "artist": None,
        "album": None,
        "year": None,
        "track": None,
        "duration": None,
        "cover": False,
        "art": False,
    }
    if MutagenFile is None:
        return info
    try:
        media = MutagenFile(path)
    except Exception:
        return info
    if media is None:
        return info

    stream = getattr(media, "info", None)
    length = getattr(stream, "length", None)
    if isinstance(length, (int, float)) and length > 0:
        info["duration"] = float(length)

    info["title"] = _first_tag(media, ("title", "TIT2", "\xa9nam"))
    info["artist"] = _first_tag(media, ("artist", "TPE1", "\xa9ART", "albumartist", "TPE2"))
    info["album"] = _first_tag(media, ("album", "TALB", "\xa9alb"))
    info["year"] = _year_tag(media)
    info["track"] = _track_tag(media)
    info["cover"] = _has_cover(media)
    info["art"] = info["cover"]  # artwork of its own, before any frame fallback
    # A video always has a picture to show: fall back to a frame from the clip.
    if not info["cover"] and path.suffix.lower() in VIDEO_EXT:
        info["cover"] = True
    return info


def _raw_tags(path: Path) -> dict:
    """Tag values exactly as stored, so undo can put back a full date."""
    try:
        media = MutagenFile(path) if MutagenFile is not None else None
    except Exception:
        media = None
    if media is None:
        return {key: "" for key in TAG_KEYS}
    return {
        "title": _first_tag(media, ("title", "TIT2", "\xa9nam")) or "",
        "artist": _first_tag(media, ("artist", "TPE1", "\xa9ART", "albumartist", "TPE2")) or "",
        "album": _first_tag(media, ("album", "TALB", "\xa9alb")) or "",
        "year": _first_tag(media, ("date", "TDRC", "TYER", "\xa9day")) or "",
        "track": _track_tag(media) or "",
    }


def _year_tag(media) -> Optional[str]:
    """The year part of a date tag: files often store a full YYYY-MM-DD."""
    text = _first_tag(media, ("date", "TDRC", "TYER", "\xa9day"))
    if not text:
        return None
    match = re.match(r"\d{4}", text)
    return match.group(0) if match else text


def _track_tag(media) -> Optional[str]:
    """Track number as text — ID3/Vorbis keep it as a string, MP4 as a pair."""
    text = _first_tag(media, ("tracknumber", "TRCK"))
    if text:
        return text
    try:
        pairs = media.get("trkn")
    except Exception:
        pairs = None
    if pairs:
        number, total = pairs[0]
        return f"{number}/{total}" if total else str(number)
    return None


def _has_cover(media) -> bool:
    if getattr(media, "pictures", None):
        return True
    tags = getattr(media, "tags", None)
    if tags is None:
        return False
    getall = getattr(tags, "getall", None)
    if getall:
        try:
            if getall("APIC"):
                return True
        except Exception:
            pass
    try:
        if tags.get("covr"):
            return True
    except Exception:
        pass
    return False


TAG_KEYS = ("title", "artist", "album", "year", "track")


def _blank_fields(fields: dict) -> dict:
    """Keep only the tag keys that were actually supplied."""
    return {key: fields[key] for key in TAG_KEYS if key in fields}


def _write_tags(
    path: Path,
    fields: dict,
    cover: Optional[tuple] = None,
    drop_cover: bool = False,
) -> Optional[str]:
    """Write tag fields (and optionally the cover). None on success, else a message."""
    if MutagenFile is None:
        return "Tag writing is unavailable in this environment."
    try:
        media = MutagenFile(path)
    except Exception as exc:
        return f"Could not read that file's tags: {exc}"
    if media is None:
        return "That file type has no editable tags."

    suffix = path.suffix.lower()
    wanted = _blank_fields(fields)
    try:
        tags = getattr(media, "tags", None)
        if ID3 is not None and isinstance(tags, ID3):
            _apply_id3(tags, wanted, cover, drop_cover)
        elif MP4 is not None and isinstance(media, MP4):
            _apply_mp4(media, wanted, cover, drop_cover)
        elif tags is not None and suffix in {".flac", ".ogg", ".opus"}:
            if cover or drop_cover:
                return "Cover art can only be replaced on mp3, m4a and mp4 files."
            for key, atom in VORBIS_KEYS.items():
                if key not in wanted:
                    continue
                if wanted[key]:
                    media[atom] = wanted[key]
                elif atom in media:
                    del media[atom]
        elif ID3 is not None and suffix in {".mp3", ".wav", ".aiff"}:
            for key in TAG_KEYS:
                if key in wanted:
                    break
            else:
                return None
            media.add_tags()
            _apply_id3(media.tags, wanted, cover, drop_cover)
        else:
            return None  # mkv/webm and friends: the file rename still happens
        media.save()
    except Exception as exc:
        return f"Could not save the tags: {exc}"
    return None


VORBIS_KEYS = {
    "title": "title",
    "artist": "artist",
    "album": "album",
    "year": "date",
    "track": "tracknumber",
}


def _apply_id3(tags, fields: dict, cover, drop_cover: bool) -> None:
    frames = {"title": (TIT2, "TIT2"), "artist": (TPE1, "TPE1"), "album": (TALB, "TALB")}
    if TDRC is not None:
        frames["year"] = (TDRC, "TDRC")
    if TRCK is not None:
        frames["track"] = (TRCK, "TRCK")
    for key, (frame, frame_id) in frames.items():
        if key not in fields:
            continue
        if fields[key]:
            tags.setall(frame_id, [frame(encoding=3, text=[fields[key]])])
        else:
            tags.delall(frame_id)
    if drop_cover:
        tags.delall("APIC")
    if cover:
        data, mime = cover
        tags.setall("APIC", [APIC(encoding=3, mime=mime, type=3, desc="Cover", data=data)])


def _apply_mp4(media, fields: dict, cover, drop_cover: bool) -> None:
    atoms = {"title": "\xa9nam", "artist": "\xa9ART", "album": "\xa9alb", "year": "\xa9day"}
    for key, atom in atoms.items():
        if key not in fields:
            continue
        if fields[key]:
            media[atom] = [fields[key]]
        elif atom in media:
            del media[atom]
    if "track" in fields:
        if fields["track"]:
            number, _, total = fields["track"].partition("/")
            media["trkn"] = [(int(number or 0), int(total or 0))]
        elif "trkn" in media:
            del media["trkn"]
    if drop_cover and "covr" in media:
        del media["covr"]
    if cover:
        data, mime = cover
        fmt = MP4Cover.FORMAT_PNG if mime == "image/png" else MP4Cover.FORMAT_JPEG
        media["covr"] = [MP4Cover(data, imageformat=fmt)]


def _clean_file_name(raw: str, current: Path) -> str:
    suffix = current.suffix
    name = BAD_NAME_RE.sub("", (raw or "").strip()).strip(" .")
    if not name:
        raise HTTPException(status_code=400, detail="That file name would be empty.")
    if suffix:
        typed = Path(name).suffix
        if typed.lower() != suffix.lower():
            if typed:
                raise HTTPException(
                    status_code=400,
                    detail=f"Keep the {suffix} extension so the file still plays.",
                )
            name += suffix
    if name.startswith("."):
        raise HTTPException(status_code=400, detail="File names cannot start with a dot.")
    if len(name) > 180:
        raise HTTPException(status_code=400, detail="That file name is too long.")
    return name


def _frame_cover(path: Path) -> Optional[bytes]:
    """A JPEG taken from the video itself, for clips with no artwork."""
    try:
        stat = path.stat()
    except OSError:
        return None
    key = hashlib.sha1(
        f"{path}|{stat.st_mtime_ns}|{stat.st_size}".encode("utf-8", "replace")
    ).hexdigest()
    cached = COVER_CACHE / f"{key}-v2.jpg"
    try:
        if cached.exists() and cached.stat().st_size:
            return cached.read_bytes()
    except OSError:
        pass
    ffmpeg = _ffmpeg_exe()
    if ffmpeg is None:
        return None
    try:
        COVER_CACHE.mkdir(parents=True, exist_ok=True)
    except OSError:
        return None
    with COVER_LOCK:
        try:
            if cached.exists() and cached.stat().st_size:
                return cached.read_bytes()
        except OSError:
            pass
        # Ten percent in skips title cards and fades; short clips seek less.
        seek = "2"
        try:
            probe_exe = _ffprobe_exe()
            if probe_exe is None:
                raise FileNotFoundError("ffprobe")
            probe = subprocess.run(
                [str(probe_exe), "-v", "error",
                 "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                capture_output=True, text=True, timeout=10,
            )
            length = float(probe.stdout.strip())
            if length > 20:
                seek = f"{min(10.0, length * 0.1):.1f}"
        except Exception:
            pass
        best: Optional[bytes] = None
        for at in (seek, "2", "0"):
            try:
                subprocess.run(
                    [
                        str(ffmpeg), "-y", "-v", "error", "-ss", at, "-i", str(path),
                        "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "3", str(cached),
                    ],
                    capture_output=True,
                    timeout=25,
                )
            except Exception:
                continue
            try:
                if cached.exists() and cached.stat().st_size:
                    best = cached.read_bytes()
                    if len(best) >= 3000:  # a nearly black frame is not a cover
                        return best
            except OSError:
                pass
        if best is not None:
            # Let ffmpeg pick the most representative frame instead of a fade.
            try:
                subprocess.run(
                    [
                        str(ffmpeg), "-y", "-v", "error", "-i", str(path),
                        "-vf", "thumbnail=100,scale=480:-2", "-frames:v", "1", "-q:v", "3", str(cached),
                    ],
                    capture_output=True,
                    timeout=30,
                )
                if cached.exists() and cached.stat().st_size > len(best):
                    best = cached.read_bytes()
            except Exception:
                pass
            return best
    return None


def _cover_bytes(path: Path) -> Optional[tuple]:
    if MutagenFile is None:
        return None
    try:
        media = MutagenFile(path)
    except Exception:
        return None
    if media is None:
        return None

    pictures = getattr(media, "pictures", None)
    if pictures:
        return bytes(pictures[0].data), pictures[0].mime or "image/jpeg"

    tags = getattr(media, "tags", None)
    if tags is None:
        return None

    getall = getattr(tags, "getall", None)
    if getall:
        try:
            frames = getall("APIC")
            if frames:
                return bytes(frames[0].data), frames[0].mime or "image/jpeg"
        except Exception:
            pass

    try:
        covr = tags.get("covr")
    except Exception:
        covr = None
    if covr:
        art = covr[0]
        mime = "image/png" if getattr(art, "imageformat", 13) == 14 else "image/jpeg"
        return bytes(art), mime
    return None


def load_settings() -> dict:
    try:
        data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except Exception:
        data = {}
    if not isinstance(data, dict):
        data = {}
    excluded = [item for item in data.get("excluded_folders", []) if isinstance(item, str)]
    return {"excluded_folders": excluded}


def save_settings(settings: dict) -> None:
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_PATH.write_text(json.dumps(settings, indent=2), encoding="utf-8")


def _excluded_paths() -> List[Path]:
    """Folders under ~/Music that the user has switched out of the library."""
    root = MUSIC_ROOT.resolve()
    found: List[Path] = []
    for item in load_settings()["excluded_folders"]:
        candidate = (MUSIC_ROOT / item).resolve()
        if candidate != root and root in candidate.parents:
            found.append(candidate)
    return found


def _is_excluded(path: Path, excluded: List[Path]) -> bool:
    resolved = path.resolve()
    return any(resolved == entry or entry in resolved.parents for entry in excluded)


def scan_library() -> List[dict]:
    items: List[dict] = []
    if not MUSIC_ROOT.exists():
        return items
    excluded = _excluded_paths()
    root = MUSIC_ROOT.resolve()

    with _scan_lock:
        seen = 0
        for dirpath, dirnames, filenames in os.walk(MUSIC_ROOT):
            folder = Path(dirpath)
            dirnames[:] = sorted(
                name for name in dirnames if not _is_excluded(folder / name, excluded)
            )
            for name in sorted(filenames):
                if seen >= SCAN_LIMIT:
                    break
                path = folder / name
                if path.suffix.lower() not in MEDIA_EXT:
                    continue
                try:
                    stat = path.stat()
                except OSError:
                    continue
                seen += 1

                key = str(path)
                with _cache_lock:
                    cached = _cache.get(key)
                if cached and cached["mtime"] == stat.st_mtime and cached["size"] == stat.st_size:
                    items.append(cached)
                    continue

                tags = _read_tags(path)
                record = {
                    "path": str(path.relative_to(MUSIC_ROOT)),
                    "name": path.name,
                    "title": tags["title"] or path.stem,
                    "artist": tags["artist"] or (folder.name if folder != root else ""),
                    "album": tags["album"] or "",
                    "duration": tags["duration"],
                    "size": stat.st_size,
                    "mtime": stat.st_mtime,
                    "kind": "video" if path.suffix.lower() in VIDEO_EXT else "audio",
                    "cover": tags["cover"],
                    "art": tags["art"],
                    "year": tags["year"] or "",
                    "track": tags["track"] or "",
                }
                with _cache_lock:
                    _cache[key] = record
                items.append(record)

    items.sort(key=lambda row: row["mtime"], reverse=True)
    return items


def safe_path(rel: str) -> Path:
    root = MUSIC_ROOT.resolve()
    candidate = (root / rel).resolve() if rel else root
    if candidate != root and root not in candidate.parents:
        raise HTTPException(status_code=400, detail="That path is outside the music folder.")
    if candidate == root:
        return candidate
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="That file is no longer there.")
    return candidate


# --------------------------------------------------------------------------- #
# jobs
# --------------------------------------------------------------------------- #


@dataclass
class Job:
    id: str
    url: str
    mode: str
    kind: str
    status: str = "queued"
    progress: float = 0.0
    line: str = ""
    log: List[str] = field(default_factory=list)
    outputs: List[str] = field(default_factory=list)
    error: Optional[str] = None
    created: float = field(default_factory=time.time)
    started: Optional[float] = None
    finished: Optional[float] = None
    proc: Optional[subprocess.Popen] = None

    def public(self) -> dict:
        return {
            "id": self.id,
            "url": self.url,
            "mode": self.mode,
            "kind": self.kind,
            "status": self.status,
            "progress": round(self.progress, 1),
            "line": self.line,
            "log": self.log[-5:],
            "outputs": self.outputs,
            "error": self.error,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
        }


JOBS: Dict[str, Job] = {}
JOBS_LOCK = threading.Lock()
WORK_QUEUE: "queue.Queue[Job]" = queue.Queue()


def _tool(*names: str) -> List[str]:
    """Prefer the console script sitting next to this venv's python."""
    for name in names:
        sibling = Path(sys.executable).with_name(name)
        if sibling.exists():
            return [str(sibling)]
        found = shutil.which(name)
        if found:
            return [found]
    return [sys.executable, "-m", names[-1].replace("-", "_")]


FFMPEG_HINT = (
    "FFmpeg is missing or broken on this Mac. In Terminal, run: brew reinstall ffmpeg "
    "(or brew upgrade ffmpeg-full) — then try again."
)


def _program_runs(path: Path) -> bool:
    """True when this program starts and answers, not just when its file exists."""
    try:
        done = subprocess.run(
            [str(path), "-version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=4,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return done.returncode == 0


def _executable(path: Path) -> Optional[Path]:
    try:
        if path.is_file() and os.access(path, os.X_OK):
            return path
    except OSError:
        pass
    return None


def _program_candidates(name: str) -> List[Path]:
    """Places a helper may live, best first.

    Homebrew can leave the ffmpeg on PATH broken after a library upgrade, so
    every place is tried, not only the first file that exists.
    """
    found: List[Path] = []

    def add(raw) -> None:
        path = _executable(Path(raw).expanduser()) if raw else None
        if path is not None and path not in found:
            found.append(path)

    choice = os.environ.get("LINKGO_FFMPEG")
    if choice:
        chosen = Path(choice).expanduser()
        add(chosen if name == "ffmpeg" else chosen.parent / name)
    add(Path(sys.executable).with_name(name))
    add(shutil.which(name))
    for folder in (
        "/opt/homebrew/opt/ffmpeg/bin",
        "/opt/homebrew/opt/ffmpeg-full/bin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
    ):
        add(Path(folder) / name)
    for folder in (Path.home() / ".spotdl", Path.home() / ".config" / "spotdl"):
        add(folder / name)
    return found


def _media_tools() -> tuple:
    """Working ffmpeg and ffprobe, even when the first one on PATH is broken.

    A pair in the same folder is preferred, because yt-dlp finds ffprobe beside
    the ffmpeg it is given. Returns (None, None) when no ffmpeg can start.
    """
    fallback: Optional[Path] = None
    for path in _program_candidates("ffmpeg"):
        if not _program_runs(path):
            continue
        sibling = _executable(path.with_name("ffprobe"))
        if sibling is not None and _program_runs(sibling):
            return path, sibling
        if fallback is None:
            fallback = path
    if fallback is None:
        return None, None
    for path in _program_candidates("ffprobe"):
        if _program_runs(path):
            return fallback, path
    return fallback, None


def _ffmpeg_exe() -> Optional[Path]:
    return _media_tools()[0]


def _ffprobe_exe() -> Optional[Path]:
    return _media_tools()[1]


def _ytdlp_ffmpeg_args() -> List[str]:
    """Point yt-dlp at the working ffmpeg, not a broken one on PATH."""
    ffmpeg, probe = _media_tools()
    if ffmpeg is None:
        return []
    if probe is not None and probe.parent == ffmpeg.parent:
        return ["--ffmpeg-location", str(ffmpeg.parent)]
    return ["--ffmpeg-location", str(ffmpeg)]


def _spotdl_ffmpeg_args() -> List[str]:
    """Give spotDL the same working ffmpeg."""
    ffmpeg = _ffmpeg_exe()
    return ["--ffmpeg", str(ffmpeg)] if ffmpeg is not None else []


def _looks_like_ffmpeg_error(text: str) -> bool:
    """True when a download failed because ffmpeg or ffprobe is missing or broken."""
    lowered = (text or "").lower()
    return any(
        marker in lowered
        for marker in (
            "ffmpeg not found",
            "ffprobe not found",
            "ffmpeg is not installed",
            "not a valid ffmpeg",
            "library not loaded",
            "failed to convert",
            "ffmpeg_error_",
        )
    )


def detect_kind(url: str) -> str:
    if SPOTIFY_RE.search(url):
        return "spotify"
    return "ytdlp"


def _tiktok_photo_embed(url: str) -> Optional[str]:
    """The embed address for a TikTok photo post, else None."""
    photo = TIKTOK_PHOTO_RE.match(url or "")
    return f"https://www.tiktok.com/embed/{photo.group('id')}" if photo else None


def _follow_short_link(url: str, timeout: float = 10.0) -> str:
    """Where a TikTok share link points, or "" when it cannot be followed."""
    request = urllib.request.Request(
        url, method="HEAD", headers={"User-Agent": TIKTOK_SHORT_UA}
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.geturl() or ""
    except (OSError, ValueError, http.client.HTTPException):
        return ""


def download_url(url: str) -> str:
    """The address to hand the downloader. A TikTok photo post — and a share link
    that points at one — is asked for by id at its embed address, which yt-dlp
    reads; the pasted link is left untouched otherwise."""
    photo = _tiktok_photo_embed(url)
    if photo:
        return photo
    if TIKTOK_SHORT_RE.match(url or ""):
        photo = _tiktok_photo_embed(_follow_short_link(url))
        if photo:
            return photo
    return url


def build_command(job: Job) -> List[str]:
    if job.kind == "spotify":
        return _tool("spotdl") + [
            job.url,
            "--simple-tui",
            "--print-errors",
            "--output",
            str(MUSIC_ROOT / "{title}.{output-ext}"),
        ] + _spotdl_ffmpeg_args()

    url = download_url(job.url)
    command = _tool("yt-dlp") + [
        url,
        "--newline",
        "--no-mtime",
        "--embed-metadata",
        "--embed-thumbnail",
        "-o",
        str(MUSIC_ROOT / "%(title)s.%(ext)s"),
    ] + _ytdlp_auth_args() + _ytdlp_ffmpeg_args()
    # A photo post has no video file to fetch, so either mode keeps its sound
    # (tagged, with its cover art) rather than failing on a video format.
    if job.mode == "audio" or url != job.url:
        return command + ["-x", "--audio-format", "mp3", "--audio-quality", "0"]
    # Safari and QuickTime play H.264 with AAC; AV1 and Opus do not always play.
    return command + [
        "-f",
        "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/bv*[vcodec^=avc1]+ba/b",
        "--merge-output-format",
        "mp4",
    ]


# Pictures live in one folder — ~/Pictures/Linkgo — rather than a tree of site
# names; numbering the files keeps a carousel in the order it was posted.
GALLERY_NAME = "{num:02}_{filename}.{extension}"
# A TikTok slideshow also carries the post's sound; Images mode is after pictures.
GALLERY_NO_AUDIO = "extension not in ('mp3', 'm4a', 'opus', 'wav', 'aac', 'flac')"
# Instagram answers a signed-out request with 401 for every post, so the browser
# that is already signed in is asked for its cookies. Most likely first.
GALLERY_BROWSERS = (
    ("Google Chrome", "chrome"),
    ("Brave Browser", "brave"),
    ("Microsoft Edge", "edge"),
    ("Firefox", "firefox"),
    ("Safari", "safari"),
)


def _gallery_browsers() -> List[str]:
    """The gallery-dl cookie sources this Mac can actually offer."""
    return [
        slug
        for app, slug in GALLERY_BROWSERS
        if Path("/Applications", f"{app}.app").exists()
    ]


def _gallery_command(job: Job, browser: Optional[str]) -> List[str]:
    command = _tool("gallery-dl") + [
        job.url,
        "--dest",
        str(IMAGES_ROOT),
        "--no-mtime",
        "-o",
        "directory=[]",
        "--filename",
        GALLERY_NAME,
        "--filter",
        GALLERY_NO_AUDIO,
    ]
    if browser:
        command += ["--cookies-from-browser", browser]
    return command


def _scan_images() -> set:
    """Every picture in the images folder, as absolute paths (carousel clips too)."""
    if not IMAGES_ROOT.exists():
        return set()
    found = set()
    for path in IMAGES_ROOT.rglob("*"):
        if path.is_file() and path.suffix.lower() in IMAGE_EXT | VIDEO_EXT:
            found.add(str(path))
    return found


def image_path(rel: str) -> Path:
    """A picture inside the images folder; anything that leads out of it is refused."""
    root = IMAGES_ROOT.resolve()
    candidate = (IMAGES_ROOT / rel).resolve()
    if candidate != root and root not in candidate.parents:
        raise HTTPException(status_code=400, detail="That picture is outside the images folder.")
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="That picture is no longer there.")
    return candidate


def _has_video_stream(path: Path) -> bool:
    """True when the converted file actually carries a picture track."""
    ffprobe = _ffprobe_exe()
    if not ffprobe:
        return True  # cannot check; do not block a recording over it
    try:
        result = subprocess.run(
            [
                str(ffprobe), "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=codec_type", "-of", "csv=p=0", str(path),
            ],
            capture_output=True,
            text=True,
            errors="replace",
        )
    except Exception:
        return True
    return "video" in (result.stdout or "")


def _safe_stem(text: str, limit: int = 120) -> str:
    """Turn a title into a file name that cannot escape the music folder."""
    stem = BAD_NAME_RE.sub("", text or "").strip(" .")
    return (stem or "Recording")[:limit].strip(" .") or "Recording"


def _tag_recording(path: Path, title: str, artist: str, cover: Optional[bytes]) -> Optional[str]:
    if ID3 is None or TIT2 is None:
        return None
    try:
        tags = ID3()
        tags.add(TIT2(encoding=3, text=[title]))
        if TPE1 is not None:
            tags.add(TPE1(encoding=3, text=[artist]))
        if cover and APIC is not None:
            mime = "image/png" if cover[:4] == b"\x89PNG" else "image/jpeg"
            tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=cover))
        tags.save(path)
    except Exception as exc:
        return f"Saved without tags: {exc}"
    return None


def _stream(job: Job, command: List[str]) -> Optional[int]:
    """Run a downloader with its output echoed into the job; None if it never ran."""
    job.log.append("$ " + " ".join(command))
    try:
        job.proc = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            cwd=str(MUSIC_ROOT),
            errors="replace",
        )
    except Exception as exc:
        job.error = f"Could not start the downloader: {exc}"
        return None

    assert job.proc.stdout is not None
    for raw in job.proc.stdout:
        line = raw.strip()
        if not line:
            continue
        job.line = line[:180]
        job.log.append(line[:400])
        match = PCT_RE.search(line)
        if match:
            try:
                job.progress = max(job.progress, min(99.0, float(match.group(1))))
            except ValueError:
                pass
    return job.proc.wait()


def _run_gallery(job: Job) -> None:
    """Save a post's pictures, asking a signed-in browser only when the plain
    request is refused — Instagram requires a session, TikTok does not."""
    before = _scan_images()
    failure = ""
    for index, browser in enumerate([None] + _gallery_browsers()):
        if job.status == "cancelled":
            job.line = "Cancelled"
            job.finished = time.time()
            return
        if browser:
            job.line = f"Trying your {browser} session…"
            job.log.append("-- " + job.line)
        code = _stream(job, _gallery_command(job, browser))
        if code is None:  # could not even start gallery-dl
            job.status = "error"
            job.finished = time.time()
            return
        if job.status == "cancelled":
            job.line = "Cancelled"
            job.finished = time.time()
            return

        fresh = sorted(_scan_images() - before)
        if fresh:
            job.outputs = fresh
            job.status = "done"
            job.progress = 100.0
            job.line = f"Saved {len(fresh)} file{'s' if len(fresh) != 1 else ''}"
            job.finished = time.time()
            return
        if code == 0:  # the post's pictures are already in the folder
            job.status = "done"
            job.progress = 100.0
            job.line = "Already in your images folder"
            job.finished = time.time()
            return
        failure = job.log[-1] if job.log else f"The downloader exited with code {code}."

    job.status = "error"
    job.error = failure + (
        " That page may need a session: sign in to it in your browser and try "
        "again. Pictures are saved in ~/Pictures/Linkgo."
    )
    job.finished = time.time()


def run_job(job: Job) -> None:
    if job.status == "cancelled":  # cancelled while it was still queued
        return
    job.status = "running"
    job.started = time.time()
    if job.mode == "images":
        _run_gallery(job)
        return

    before = {row["path"] for row in scan_library()}
    code = _stream(job, build_command(job))
    job.finished = time.time()
    if job.status == "cancelled":  # terminate() lands here as a non-zero exit
        job.line = "Cancelled"
        return
    if code is None:
        job.status = "error"
        return
    after = scan_library()
    job.outputs = [row["path"] for row in after if row["path"] not in before]

    if code == 0:
        job.status = "done"
        job.progress = 100.0
        job.line = "Saved" if job.outputs else "Already in your library"
    else:
        job.status = "error"
        failure = job.log[-1] if job.log else f"The downloader exited with code {code}."
        if _looks_like_ffmpeg_error("\n".join(job.log)):
            job.error = FFMPEG_HINT
        else:
            job.error = failure
            if job.kind == "ytdlp":
                if any("No video formats found" in line for line in job.log):
                    job.error += " That post holds pictures, not video — choose Images to save them."
                else:
                    job.error += (
                        " If that page only streams audio and there is no file to fetch, "
                        "use Record a Tab."
                    )


def worker() -> None:
    while True:
        pending = WORK_QUEUE.get()
        try:
            run_job(pending)
        except Exception as exc:  # keep the worker alive whatever happens
            pending.status = "error"
            pending.error = str(exc)
            pending.finished = time.time()
        finally:
            WORK_QUEUE.task_done()


threading.Thread(target=worker, name="crate-worker", daemon=True).start()


# --------------------------------------------------------------------------- #
# api
# --------------------------------------------------------------------------- #


class AddRequest(BaseModel):
    urls: List[str] = []
    mode: str = "audio"


class RevealRequest(BaseModel):
    path: str = ""


class RenameRequest(BaseModel):
    path: str = ""
    title: str = ""
    filename: str = ""
    artist: Optional[str] = None
    album: Optional[str] = None
    year: Optional[str] = None
    track: Optional[str] = None


@app.get("/")
def index() -> HTMLResponse:
    # Fill the build number in from UI_VERSION, and never let a browser keep an
    # old page whose script tags point at old assets.
    html = (HERE / "static" / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(
        html.replace("__UI_VERSION__", UI_VERSION),
        headers={"Cache-Control": "no-store, must-revalidate"},
    )


@app.get("/api/state")
def state() -> dict:
    return {
        "ui": UI_VERSION,
        "music_root": str(MUSIC_ROOT),
        "images_root": str(IMAGES_ROOT),
        "exists": MUSIC_ROOT.exists(),
        "count": len(scan_library()),
        "spotdl": Path(sys.executable).with_name("spotdl").exists() or shutil.which("spotdl") is not None,
        "ytdlp": Path(sys.executable).with_name("yt-dlp").exists() or shutil.which("yt-dlp") is not None,
    }


class FolderToggle(BaseModel):
    path: str = ""
    included: bool = True


class TrashRequest(BaseModel):
    paths: List[str] = []


class PlaylistCreate(BaseModel):
    name: str
    paths: List[str] = []


class ChannelRequest(BaseModel):
    url: str


class PlaylistPaths(BaseModel):
    paths: List[str] = []


@app.get("/api/library")
def library() -> dict:
    return {"items": scan_library()}


@app.get("/api/folders")
def folders() -> dict:
    """Folders inside ~/Music that hold media, and whether the library scans them."""
    root = MUSIC_ROOT.resolve()
    excluded = _excluded_paths()
    totals: Dict[str, int] = {}
    if MUSIC_ROOT.exists():
        for dirpath, _dirnames, filenames in os.walk(MUSIC_ROOT):
            folder = Path(dirpath)
            count = sum(1 for name in filenames if Path(name).suffix.lower() in MEDIA_EXT)
            if not count:
                continue
            node = folder.relative_to(MUSIC_ROOT)
            while True:  # count towards this folder and every folder above it
                totals[str(node)] = totals.get(str(node), 0) + count
                if str(node) == ".":
                    break
                node = node.parent

    rows: List[dict] = []
    for rel, count in totals.items():
        if rel == ".":
            continue
        folder = (MUSIC_ROOT / rel).resolve()
        own = folder in excluded
        inherited = not own and _is_excluded(folder, excluded)
        rows.append(
            {
                "path": rel,
                "count": count,
                "included": not own and not inherited,
                "inherited": inherited,
            }
        )
    rows.sort(key=lambda row: row["path"].lower())
    return {"root": str(MUSIC_ROOT), "folders": rows}


@app.post("/api/folders")
def toggle_folder(payload: FolderToggle) -> dict:
    """Include or exclude a folder (and everything under it) from the library."""
    root = MUSIC_ROOT.resolve()
    target = (MUSIC_ROOT / payload.path).resolve()
    if target == root or root not in target.parents:
        raise HTTPException(status_code=400, detail="That folder is outside the music folder.")
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="That folder is not there any more.")

    settings = load_settings()
    kept = []
    for item in settings["excluded_folders"]:
        candidate = (MUSIC_ROOT / item).resolve()
        if candidate == target or target in candidate.parents:
            continue  # covered by the new answer
        kept.append(item)
    if not payload.included:
        kept.append(str(target.relative_to(root)))
    settings["excluded_folders"] = sorted(set(kept))
    save_settings(settings)
    with _cache_lock:
        _cache.clear()
    return {"ok": True, "included": payload.included}


# --------------------------------------------------------------------------- #
# playlists
# --------------------------------------------------------------------------- #

PLAYLISTS_PATH = Path.home() / "Library" / "Application Support" / "Linkgo" / "playlists.json"
PLAYLISTS_LOCK = threading.Lock()
PLAYLIST_MAX = 200


def load_playlists() -> List[dict]:
    """Saved playlists, straight off disk; a missing or broken file is just empty."""
    try:
        data = json.loads(PLAYLISTS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = data.get("playlists") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    clean: List[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()[:80]
        playlist_id = str(row.get("id") or "").strip()
        paths = row.get("paths")
        if not name or not playlist_id or not isinstance(paths, list):
            continue
        clean.append(
            {
                "id": playlist_id,
                "name": name,
                "paths": [str(path) for path in paths if isinstance(path, str)],
            }
        )
    return clean[:PLAYLIST_MAX]


def save_playlists(rows: List[dict]) -> None:
    PLAYLISTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = PLAYLISTS_PATH.with_name("playlists.tmp")
    temp.write_text(json.dumps({"playlists": rows}, indent=2, ensure_ascii=False), encoding="utf-8")
    temp.replace(PLAYLISTS_PATH)


def _playlist_public(row: dict) -> dict:
    return {"id": row["id"], "name": row["name"], "paths": list(row["paths"]), "count": len(row["paths"])}


def _playlist(rows: List[dict], playlist_id: str) -> dict:
    for row in rows:
        if row["id"] == playlist_id:
            return row
    raise HTTPException(status_code=404, detail="That playlist is gone.")


def _library_paths(paths: List[str]) -> List[str]:
    """Keep the files that are still in the music folder, as relative paths."""
    root = MUSIC_ROOT.resolve()
    kept: List[str] = []
    for raw in paths:
        try:
            target = safe_path(str(raw))
        except HTTPException:
            continue
        rel = str(target.relative_to(root))
        if rel not in kept:
            kept.append(rel)
    return kept


@app.get("/api/playlists")
def playlists() -> dict:
    with PLAYLISTS_LOCK:
        rows = load_playlists()
    return {"playlists": [_playlist_public(row) for row in rows]}


@app.post("/api/playlists")
def create_playlist(payload: PlaylistCreate) -> dict:
    name = payload.name.strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="Give the playlist a name.")
    with PLAYLISTS_LOCK:
        rows = load_playlists()
        if len(rows) >= PLAYLIST_MAX:
            raise HTTPException(status_code=400, detail=f"{PLAYLIST_MAX} playlists is the limit.")
        row = {"id": uuid.uuid4().hex[:10], "name": name, "paths": _library_paths(payload.paths)}
        rows.append(row)
        save_playlists(rows)
    return {"playlist": _playlist_public(row)}


@app.post("/api/playlists/{playlist_id}/add")
def add_to_playlist(playlist_id: str, payload: PlaylistPaths) -> dict:
    paths = _library_paths(payload.paths)
    if not paths:
        raise HTTPException(status_code=400, detail="That file is not in the music folder any more.")
    with PLAYLISTS_LOCK:
        rows = load_playlists()
        row = _playlist(rows, playlist_id)
        for path in paths:
            if path not in row["paths"]:
                row["paths"].append(path)
        save_playlists(rows)
    return {"playlist": _playlist_public(row)}


@app.post("/api/playlists/{playlist_id}/remove")
def remove_from_playlist(playlist_id: str, payload: PlaylistPaths) -> dict:
    dropping = {str(path) for path in payload.paths}
    with PLAYLISTS_LOCK:
        rows = load_playlists()
        row = _playlist(rows, playlist_id)
        row["paths"] = [path for path in row["paths"] if path not in dropping]
        save_playlists(rows)
    return {"playlist": _playlist_public(row)}


@app.delete("/api/playlists/{playlist_id}")
def delete_playlist(playlist_id: str) -> dict:
    with PLAYLISTS_LOCK:
        rows = load_playlists()
        _playlist(rows, playlist_id)
        save_playlists([row for row in rows if row["id"] != playlist_id])
    return {"ok": True}


def _m3u_name(name: str) -> str:
    """A playlist name that works as a file name: no separators, no trailing dots."""
    cleaned = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", " ", name)
    return (re.sub(r"\s+", " ", cleaned).strip(" .") or "Playlist")[:80]


@app.post("/api/playlists/{playlist_id}/m3u")
def export_playlist(playlist_id: str) -> dict:
    """Write the playlist into the music folder as an .m3u8 — the same shape spotDL's
    --m3u writes — so VLC, IINA or any player that reads playlists can open it."""
    with PLAYLISTS_LOCK:
        rows = load_playlists()
        row = _playlist(rows, playlist_id)
    paths = _library_paths(row["paths"])
    if not paths:
        raise HTTPException(status_code=400, detail="That playlist has no tracks to export.")

    songs = {item["path"]: item for item in scan_library()}
    root = MUSIC_ROOT.resolve()
    lines = ["#EXTM3U"]
    for rel in paths:
        song = songs.get(rel, {})
        artist = song.get("artist") or "Unknown artist"
        title = song.get("title") or Path(rel).stem
        seconds = int(round(song.get("duration") or 0))
        lines.append(f"#EXTINF:{seconds if seconds > 0 else -1},{artist} - {title}")
        lines.append(str(root / rel))

    name = f"{_m3u_name(row['name'])}.m3u8"
    target = root / name
    temp = target.with_name(f"{name}.tmp")
    temp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    temp.replace(target)
    return {"ok": True, "path": name, "count": len(paths)}


# --------------------------------------------------------------------------- #
# channels: IPTV playlists and channel feeds
# --------------------------------------------------------------------------- #

CHANNEL_LIMIT = 100_000
CHANNEL_LIST_BYTES = 64 * 1024 * 1024
EXTINF_ATTRS = re.compile(r'([A-Za-z0-9_-]+)="([^"]*)"')

# A feed behind an API key: the headers it needs are kept in this Mac's data
# folder and sent from here, never handed to the page, so a token is not sitting
# in the DOM or in the browser's storage. An entry is keyed by the feed's own
# address, or by its host so one key covers every address on it.

FEED_HEADERS_PATH = Path.home() / "Library" / "Application Support" / "Linkgo" / "feed_headers.json"
FEED_HEADERS_LOCK = threading.Lock()
FEED_HEADERS_MAX = 20
FEED_HEADERS_BYTES = 4096
HEADER_NAME = re.compile(r"[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}")
# urllib builds these itself; letting a feed set them can break the request.
HEADERS_LINKGO_SETS = {
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "upgrade",
    "te",
    "trailer",
    "proxy-connection",
}

# Streams that only answer a request shaped the way their provider wants: lists
# carry that in #EXTVLCOPT lines (VLC) or an #EXTHTTP JSON object (Xtream).
STREAM_HEADER_NAMES = {
    "user-agent": "User-Agent",
    "referer": "Referer",
    "referrer": "Referer",
    "origin": "Origin",
}
STREAM_UA = "Linkgo (local)"


def _clean_stream_headers(raw: object) -> Dict[str, str]:
    """Only the few headers a playlist may add, stripped of anything that could
    split a request line. A list is untrusted input; nothing else is passed on."""
    clean: Dict[str, str] = {}
    if not isinstance(raw, dict):
        return clean
    for key, value in raw.items():
        # #EXTVLCOPT names them http-user-agent / http-referrer; #EXTHTTP does not.
        name = STREAM_HEADER_NAMES.get(str(key).strip().lower().removeprefix("http-"))
        text = re.sub(r"[\r\n\x00]+", " ", str(value)).strip()[:512]
        if name and text:
            clean[name] = text
    return clean


def _header_token(headers: Dict[str, str]) -> str:
    """A channel's headers, carried in the relay URL rather than in a server map,
    so every segment a stream asks for carries them without the page holding
    server state of its own."""
    blob = json.dumps(headers, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return base64.urlsafe_b64encode(blob).decode("ascii").rstrip("=")


def _headers_from_token(token: str) -> Dict[str, str]:
    if not token or len(token) > 4096:
        return {}
    try:
        blob = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        return _clean_stream_headers(json.loads(blob))
    except (ValueError, TypeError, UnicodeDecodeError):
        return {}


# What may be fetched on the page's behalf: only addresses a playlist Linkgo
# read actually named. The page names the address in the relay URL, so without
# this anything that got a script into the page could point this Mac at its own
# admin ports or at devices on the network. Rows are admitted when a list is
# read, and whatever a playlist names — child playlists, segments, init sections,
# keys — when it is rewritten for the page, so a live stream stays playable as
# its playlist rolls forward.

STREAM_ALLOWED_MAX = 200_000
STREAM_ALLOWED: "OrderedDict[str, None]" = OrderedDict()
STREAM_ALLOWED_LOCK = threading.Lock()


def _stream_key(link: str) -> str:
    """How an address is remembered: a fragment never reaches a server."""
    return urllib.parse.urldefrag(link)[0].strip()


def _allow_stream(link: str) -> None:
    key = _stream_key(link)
    if not key.startswith(("http://", "https://")):
        return
    with STREAM_ALLOWED_LOCK:
        STREAM_ALLOWED[key] = None
        STREAM_ALLOWED.move_to_end(key)
        # A live playlist names a fresh segment every few seconds, so drop the
        # least recently used addresses instead of growing without a ceiling.
        while len(STREAM_ALLOWED) > STREAM_ALLOWED_MAX:
            STREAM_ALLOWED.popitem(last=False)


def _stream_allowed(link: str) -> bool:
    key = _stream_key(link)
    with STREAM_ALLOWED_LOCK:
        if key not in STREAM_ALLOWED:
            return False
        STREAM_ALLOWED.move_to_end(key)
        return True


def _split_extinf(line: str) -> tuple[str, str]:
    """The attribute block and the title of an #EXTINF line.

    The title follows the first comma outside quotes: channel names and user
    agents both contain commas, so splitting at the first one either way
    mangles the row.
    """
    quoted = False
    for index, char in enumerate(line):
        if char == '"':
            quoted = not quoted
        elif char == "," and not quoted:
            return line[:index], line[index + 1 :]
    return line, ""


def parse_m3u(text: str, base: str) -> tuple[List[dict], bool]:
    """Channels from an extended M3U: the #EXTINF attributes, then the stream URL.

    Handles #EXTGRP, keeps the headers a channel asks for in #EXTVLCOPT or
    #EXTHTTP, skips the rest of the directives, and resolves relative URLs
    against the playlist's own address. The second value says the list ran past
    CHANNEL_LIMIT and was cut there.
    """
    rows: List[dict] = []
    truncated = False
    attrs: Dict[str, str] = {}
    name = ""
    group = ""
    stream_headers: Dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip().lstrip("\ufeff")
        if not line:
            continue
        upper = line.upper()
        if upper.startswith("#EXTINF"):
            info, title = _split_extinf(line)
            attrs = dict(EXTINF_ATTRS.findall(info))
            name = (title or attrs.get("tvg-name") or "").strip()
            # Some lists put the request headers in the #EXTINF line itself,
            # as http-user-agent="..." beside the usual tvg- attributes.
            stream_headers.update(_clean_stream_headers(attrs))
            continue
        if upper.startswith("#EXTGRP:"):
            group = line.split(":", 1)[1].strip()
            continue
        if upper.startswith("#EXTVLCOPT:"):
            attr, _, value = line.split(":", 1)[1].partition("=")
            stream_headers.update(_clean_stream_headers({attr: value}))
            continue
        if upper.startswith("#EXTHTTP:"):
            try:
                extra = json.loads(line.split(":", 1)[1])
            except ValueError:
                extra = None
            stream_headers.update(_clean_stream_headers(extra))
            continue
        if line.startswith("#"):
            continue

        # A list that has no public stream for a channel marks the spot instead of
        # leaving it out ("[NO PUBLIC STREAM]" is the VLC convention), and joining
        # that against the playlist's address would invent a channel that 404s.
        if line.startswith("[") and line.endswith("]"):
            name, attrs, group = "", {}, ""
            continue

        target = urllib.parse.urljoin(base, line)
        parsed = urllib.parse.urlsplit(target)
        if parsed.scheme not in ("http", "https"):
            name, attrs, group = "", {}, ""
            continue
        # group-title is often "Movies;Series": one channel, two groups.
        raw_group = group or attrs.get("group-title", "")
        groups = [part.strip() for part in raw_group.split(";") if part.strip()]
        row = {
            "name": name or parsed.path.rsplit("/", 1)[-1] or target,
            "groups": list(dict.fromkeys(groups)),
            "logo": attrs.get("tvg-logo", ""),
            "url": target,
        }
        # The page cannot send these headers itself, so it plays such a channel
        # through the relay, which can: the token travels in the relay URL.
        if stream_headers:
            row["headers"] = dict(stream_headers)
            row["h"] = _header_token(stream_headers)
        rows.append(row)
        name, attrs, group, stream_headers = "", {}, "", {}
        if len(rows) >= CHANNEL_LIMIT:
            truncated = True
            break
    return rows, truncated


# A JSON feed is the other way channel lists are published: an API answers with
# channel objects instead of #EXTINF lines, and calls the fields whatever it
# likes. Each tuple below is tried in order and the first field present wins, so
# a feed needs no configuration to be read. A feed whose objects name their own
# headers keeps them, exactly as #EXTVLCOPT does for an .m3u.

JSON_URL_KEYS = (
    "stream_url",
    "streamUrl",
    "stream-url",
    "streamURL",
    "stream_url_nop2p",
    "hls_url",
    "hlsUrl",
    "m3u8_url",
    "m3u8Url",
    "manifest_url",
    "manifestUrl",
    "playback_url",
    "playbackUrl",
    "url",
    "link",
    "stream",
    "hls",
    "m3u8",
    "manifest",
    "playlist",
    "src",
    "source",
    "file",
)
JSON_NAME_KEYS = (
    "name",
    "title",
    "channel_name",
    "channelName",
    "display_name",
    "displayName",
    "tvg_name",
    "tvg-name",
    "channel",
    "label",
)
JSON_LOGO_KEYS = (
    "logo",
    "logo_url",
    "logoUrl",
    "tvg_logo",
    "tvg-logo",
    "image",
    "image_url",
    "imageUrl",
    "icon",
    "thumbnail",
    "thumb",
    "poster",
    "picture",
)
JSON_GROUP_KEYS = (
    "group_title",
    "groupTitle",
    "group-title",
    "group",
    "category",
    "categories",
    "section",
    "genre",
)
JSON_HEADER_BLOCKS = ("headers", "http_headers", "httpHeaders", "http-headers")
# A feed nested deeper than this is a page of JSON, not a channel list.
JSON_DEPTH = 12

# iptv-org's API is an index of addresses: a record names a channel id and a
# feed, and carries neither a logo nor a category. Those live in two much larger
# files, which are what its generated .m3u playlists are built from. They are
# fetched once, trimmed to what a card needs, and kept on disk, so its JSON feed
# renders like one of its playlists without carrying 12 MB of metadata into
# every read.

IPTV_API = "https://iptv-org.github.io/api/"
IPTV_META_DIR = Path.home() / "Library" / "Application Support" / "Linkgo" / "iptv-org"
IPTV_META_FILES = ("channels.json", "logos.json")
IPTV_META_TTL = 7 * 24 * 60 * 60
IPTV_META_RETRY = 60 * 60
IPTV_META_BYTES = 64 * 1024 * 1024
IPTV_META_LOCK = threading.Lock()
IPTV_META_MEMORY: dict = {"stamp": None, "channels": {}, "logos": {}}
# A channel id is a channel's name and its country, "AjmanTV.ae". A plain word
# under `channel` is a title, not an id, and is left alone.
IPTV_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\.[a-z]{2}")


def _json_text(item: dict, keys: tuple) -> str:
    """The first of these fields that holds text or a number."""
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool) or not isinstance(value, (str, int, float)):
            continue
        text = str(value).strip()
        if text:
            return text
    return ""


def _json_groups(item: dict) -> List[str]:
    """group-title is often "Movies;Series", and some feeds send a list."""
    for key in JSON_GROUP_KEYS:
        value = item.get(key)
        if isinstance(value, str):
            parts = value.split(";")
        elif isinstance(value, list):
            parts = [str(part) for part in value]
        else:
            continue
        parts = [part.strip() for part in parts if part.strip()]
        if parts:
            return list(dict.fromkeys(parts))
    return []


def _json_headers(item: dict) -> Dict[str, str]:
    """A feed that needs a Referer or a user agent says so beside the stream."""
    for key in JSON_HEADER_BLOCKS:
        value = item.get(key)
        if isinstance(value, dict):
            clean = _clean_stream_headers(value)
            if clean:
                return clean
    named: Dict[str, str] = {}
    for key, header in (
        ("referer", "referer"),
        ("referrer", "referrer"),
        ("user_agent", "user-agent"),
        ("userAgent", "user-agent"),
        ("user-agent", "user-agent"),
        ("origin", "origin"),
    ):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            named[header] = value.strip()
    return _clean_stream_headers(named)


def _json_row(item: dict, base: str, hint: str = "") -> Optional[dict]:
    """One channel object as a row, or None when it names no web address."""
    raw = _json_text(item, JSON_URL_KEYS)
    if not raw:
        return None
    target = urllib.parse.urljoin(base, raw)
    parsed = urllib.parse.urlsplit(target)
    if parsed.scheme not in ("http", "https"):
        return None
    row = {
        "name": _json_text(item, JSON_NAME_KEYS)
        or hint
        or parsed.path.rsplit("/", 1)[-1]
        or target,
        "groups": _json_groups(item),
        "logo": _json_text(item, JSON_LOGO_KEYS),
        "url": target,
    }
    headers = _json_headers(item)
    if headers:
        row["headers"] = dict(headers)
        row["h"] = _header_token(headers)
    # Kept only so a feed of ids can be dressed from iptv-org's metadata; the
    # row gives it up before it reaches the page.
    ident = _json_text(item, ("channel", "channel_id", "channelId"))
    if ident and IPTV_ID.fullmatch(ident):
        row["_id"] = {
            "channel": ident,
            "feed": _json_text(item, ("feed", "feed_id", "feedId")),
        }
    return row


def _iptv_category(slug: object) -> str:
    """"general" -> "General": the words the generated playlists use."""
    return str(slug).replace("-", " ").replace("_", " ").strip().title()


def _iptv_have_files() -> bool:
    return all((IPTV_META_DIR / name).exists() for name in IPTV_META_FILES)


def _iptv_mark_attempt(ok: bool) -> None:
    """When the metadata was last tried, so a dead network is retried hourly
    rather than on every feed read."""
    try:
        IPTV_META_DIR.mkdir(parents=True, exist_ok=True)
        (IPTV_META_DIR / "fetched.json").write_text(
            json.dumps({"at": int(time.time()), "ok": ok}), encoding="utf-8"
        )
    except OSError:
        pass


def _iptv_needs_refresh() -> bool:
    if not _iptv_have_files():
        return True
    try:
        stamp = json.loads((IPTV_META_DIR / "fetched.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return True
    if not isinstance(stamp, dict):
        return True
    try:
        at = float(stamp.get("at") or 0)
    except (TypeError, ValueError):
        return True
    window = IPTV_META_TTL if stamp.get("ok") else IPTV_META_RETRY
    return (time.time() - at) > window


def _iptv_fetch(name: str) -> List[dict]:
    request = urllib.request.Request(
        IPTV_API + name, headers={"User-Agent": STREAM_UA, "Accept": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        body = response.read(IPTV_META_BYTES + 1)
    if len(body) > IPTV_META_BYTES:
        raise ValueError(f"{name} is larger than Linkgo will keep")
    data = json.loads(body.decode("utf-8", "replace"))
    return data if isinstance(data, list) else []


def _iptv_refresh() -> None:
    """Fetch iptv-org's metadata and keep only what a card needs."""
    channels: Dict[str, List[str]] = {}
    for item in _iptv_fetch("channels.json"):
        if not isinstance(item, dict):
            continue
        cid = str(item.get("id") or "").strip()
        names: List[str] = []
        for slug in item.get("categories") or []:
            name = _iptv_category(slug)
            if name and name not in names:
                names.append(name)
        if cid and names:
            channels[cid] = names

    logos: Dict[str, str] = {}
    best: Dict[str, tuple] = {}
    for item in _iptv_fetch("logos.json"):
        if not isinstance(item, dict):
            continue
        cid = str(item.get("channel") or "").strip()
        url = str(item.get("url") or "").strip()
        if not cid or not url.startswith(("http://", "https://")):
            continue
        key = cid + "|" + str(item.get("feed") or "").strip()
        try:
            width = int(item.get("width") or 0)
        except (TypeError, ValueError):
            width = 0
        # A logo in use beats an orphaned one; among those the widest wins.
        score = (1 if item.get("in_use") else 0, width)
        if key not in best or score > best[key]:
            best[key] = score
            logos[key] = url

    IPTV_META_DIR.mkdir(parents=True, exist_ok=True)
    for name, payload in (("channels.json", channels), ("logos.json", logos)):
        temp = IPTV_META_DIR / (name + ".tmp")
        temp.write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
        temp.replace(IPTV_META_DIR / name)
    _iptv_mark_attempt(True)


def _iptv_metadata() -> tuple[Dict[str, List[str]], Dict[str, str]]:
    """The trimmed id maps, refreshed when stale, read from memory in between."""
    with IPTV_META_LOCK:
        if _iptv_needs_refresh():
            try:
                _iptv_refresh()
            except (OSError, ValueError, urllib.error.URLError, http.client.HTTPException):
                # A week-old logo still dresses a card, and metadata that cannot
                # be fetched is no reason to refuse the feed itself.
                _iptv_mark_attempt(False)
        if not _iptv_have_files():
            return {}, {}
        try:
            stamp = tuple((IPTV_META_DIR / name).stat().st_mtime for name in IPTV_META_FILES)
            if IPTV_META_MEMORY["stamp"] == stamp:
                return IPTV_META_MEMORY["channels"], IPTV_META_MEMORY["logos"]
            channels = json.loads((IPTV_META_DIR / "channels.json").read_text(encoding="utf-8"))
            logos = json.loads((IPTV_META_DIR / "logos.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}, {}
        channels = channels if isinstance(channels, dict) else {}
        logos = logos if isinstance(logos, dict) else {}
        IPTV_META_MEMORY.update({"stamp": stamp, "channels": channels, "logos": logos})
        return channels, logos


def _iptv_enrich(rows: List[dict], base: str) -> List[dict]:
    """Dress iptv-org's own feed from its metadata.

    streams.json names a channel and a feed and carries neither a logo nor a
    category; its playlists are generated by joining the same records with
    channels.json and logos.json. The id is the only way to ask those files, so
    every row gives its id up here whether or not the join runs — a row on its
    way to the page has no use for one.
    """
    idents = [row.pop("_id", None) for row in rows]
    host = urllib.parse.urlsplit(base).hostname or ""
    if host != "iptv-org.github.io" or not any(idents):
        return rows
    channels, logos = _iptv_metadata()
    if not channels and not logos:
        return rows
    for row, ident in zip(rows, idents):
        if not ident:
            continue
        channel = ident.get("channel") or ""
        feed = ident.get("feed") or ""
        if not row["logo"]:
            row["logo"] = logos.get(channel + "|" + feed) or logos.get(channel + "|") or ""
        if not row["groups"]:
            row["groups"] = list(channels.get(channel, []))
    return rows


def parse_channel_json(text: str, base: str) -> tuple[List[dict], bool]:
    """Channels from a JSON feed: every object that names a stream address.

    The page wants rows, not JSON, so an API's answer becomes the same
    {name, groups, logo, url, headers} rows an .m3u produces, in the order the
    feed writes them. Addresses are resolved against the feed's own URL, so a
    feed may name them relatively. An object that holds a list of streams lends
    its own name to the streams under it, which is how a feed that groups its
    addresses by channel is read aright. The second value says the feed held
    more channels than CHANNEL_LIMIT and was cut there.
    """
    data = json.loads(text)
    rows: List[dict] = []
    seen = set()

    def take(item: object, hint: str = "") -> None:
        if len(rows) >= CHANNEL_LIMIT:
            return
        if isinstance(item, str):
            # Some feeds are a bare array of stream addresses.
            if ".m3u8" not in item and ".mpd" not in item:
                return
            item = {"url": item}
        if not isinstance(item, dict):
            return
        row = _json_row(item, base, hint)
        if row and row["url"] not in seen:
            seen.add(row["url"])
            rows.append(row)

    def walk(node: object, hint: str = "", depth: int = 0) -> None:
        if depth > JSON_DEPTH or len(rows) >= CHANNEL_LIMIT:
            return
        if isinstance(node, list):
            for item in node:
                if isinstance(item, (dict, str)):
                    take(item, hint)
                elif isinstance(item, list):
                    walk(item, hint, depth + 1)
            return
        if isinstance(node, dict):
            own = _json_text(node, JSON_NAME_KEYS) or hint
            for value in node.values():
                if isinstance(value, (list, dict)):
                    walk(value, own, depth + 1)

    if isinstance(data, dict):
        take(data)
    walk(data)
    return rows, len(rows) >= CHANNEL_LIMIT


def _playlist_text(body: bytes, charset: Optional[str]) -> str:
    """Community lists are often GBK or Latin-1, not UTF-8; try what the server says first."""
    candidates = [charset] if charset else []
    for encoding in candidates + ["utf-8", "gb18030", "latin-1"]:
        try:
            return body.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            continue
    return body.decode("utf-8", "replace")


def _clean_feed_headers(raw: object) -> Dict[str, str]:
    """Only real header names, one line each, and nothing urllib sets itself."""
    clean: Dict[str, str] = {}
    if not isinstance(raw, dict):
        return clean
    for name, value in raw.items():
        label = str(name).strip()
        if not HEADER_NAME.fullmatch(label) or label.lower() in HEADERS_LINKGO_SETS:
            continue
        text = re.sub(r"[\r\n\x00]+", " ", str(value)).strip()[:1024]
        if not text:
            continue
        clean[label] = text
        if len(clean) >= FEED_HEADERS_MAX:
            break
    return clean


def parse_feed_headers(text: str) -> Dict[str, str]:
    """The card's lines, one `Name: value` each, as headers to send.

    Refused rather than guessed at: a line without a colon, a name that is not a
    header name, the same name twice, and a header urllib has to build itself.
    """
    raw: Dict[str, str] = {}
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, colon, value = line.partition(":")
        name = name.strip()
        if not colon:
            raise HTTPException(
                status_code=400,
                detail=f"Line {number} has no colon — write each header as Name: value.",
            )
        if not HEADER_NAME.fullmatch(name):
            raise HTTPException(
                status_code=400, detail=f"Line {number} does not start with a header name."
            )
        if name.lower() in HEADERS_LINKGO_SETS:
            raise HTTPException(
                status_code=400, detail=f"{name} is set by Linkgo itself, so it cannot be added here."
            )
        if name in raw:
            raise HTTPException(
                status_code=400, detail=f"{name} is on two lines — keep one value for it."
            )
        if not value.strip():
            raise HTTPException(
                status_code=400, detail=f"{name} has no value on line {number}."
            )
        raw[name] = value.strip()
    clean = _clean_feed_headers(raw)
    if sum(len(name) + len(value) for name, value in clean.items()) > FEED_HEADERS_BYTES:
        raise HTTPException(
            status_code=400, detail="Those headers are longer than Linkgo will keep for a feed."
        )
    return clean


def load_feed_headers() -> Dict[str, Dict[str, str]]:
    try:
        data = json.loads(FEED_HEADERS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    feeds = data.get("feeds") if isinstance(data, dict) else None
    if not isinstance(feeds, dict):
        return {}
    clean: Dict[str, Dict[str, str]] = {}
    for key, value in feeds.items():
        label = str(key).strip()
        headers = _clean_feed_headers(value)
        if label and headers:
            clean[label] = headers
    return clean


def save_feed_headers(feeds: Dict[str, Dict[str, str]]) -> None:
    """Written for this account only: the file holds credentials."""
    FEED_HEADERS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = FEED_HEADERS_PATH.with_name("feed_headers.tmp")
    temp.write_text(json.dumps({"feeds": feeds}, indent=2, ensure_ascii=False), encoding="utf-8")
    temp.chmod(0o600)
    temp.replace(FEED_HEADERS_PATH)


def feed_header_entry(url: str) -> tuple[str, Dict[str, str]]:
    """Which saved entry answers for this address: the address itself if it is
    saved, else its host. Empty when nothing is saved for it."""
    link = (url or "").strip()
    if not link:
        return "", {}
    feeds = load_feed_headers()
    if link in feeds:
        return link, feeds[link]
    host = urllib.parse.urlsplit(link).hostname or ""
    if host and host in feeds:
        return host, feeds[host]
    return "", {}


def _read_channels(link: str, timeout: int = 20) -> tuple[List[dict], bool]:
    """Fetch a playlist over http(s) and parse it, or explain why it could not."""
    parsed = urllib.parse.urlsplit(link)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(
            status_code=400,
            detail="Paste an http(s) link to an .m3u or .m3u8 playlist, or to a JSON channel feed.",
        )
    # A feed behind an API key says so in feed_headers.json; those headers are
    # sent from here, and a feed's own User-Agent replaces Linkgo's rather than
    # joining it as a second header.
    outgoing = {"User-Agent": STREAM_UA, "Accept": "*/*"}
    _key, extra = feed_header_entry(link)
    for name, value in extra.items():
        for existing in [key for key in outgoing if key.lower() == name.lower()]:
            outgoing.pop(existing)
        outgoing[name] = value
    request = urllib.request.Request(link, headers=outgoing)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(CHANNEL_LIST_BYTES + 1)
            final = response.geturl()
            content_type = response.headers.get_content_type()
            charset = response.headers.get_content_charset()
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"That address has no playlist any more (HTTP {exc.code}). "
                    "The list has probably moved or been taken down."
                ),
            ) from exc
        hint = ""
        if exc.code in (401, 403) and not feed_header_entry(link)[1]:
            hint = " If this feed needs an API key, add it under Feed headers."
        raise HTTPException(
            status_code=400, detail=f"The server answered HTTP {exc.code} {exc.reason}.{hint}"
        ) from exc
    except urllib.error.URLError as exc:
        reason = str(getattr(exc, "reason", exc))
        if isinstance(getattr(exc, "reason", None), ssl.SSLCertVerificationError) or "CERTIFICATE_VERIFY_FAILED" in reason:
            raise HTTPException(
                status_code=400,
                detail=(
                    "That server's certificate could not be verified — it does not send the "
                    "certificate chain it needs. Linkgo stops here rather than skip the check."
                ),
            ) from exc
        if "timed out" in reason or "timeout" in reason:
            raise HTTPException(
                status_code=400, detail=f"That address did not answer within {timeout} seconds."
            ) from exc
        raise HTTPException(status_code=400, detail=f"Could not reach that address: {reason}") from exc
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Could not read that playlist: {exc}") from exc

    if len(body) > CHANNEL_LIST_BYTES:
        raise HTTPException(status_code=400, detail="That playlist is too large to read.")

    text = _playlist_text(body, charset)
    opening = text.lstrip()[:1]
    if content_type == "text/html" or opening == "<":
        raise HTTPException(
            status_code=400,
            detail="That address returned a web page, not a playlist or a channel feed.",
        )

    # A JSON feed is the other published shape: the same rows, built from an
    # API's objects instead of #EXTINF lines.
    if opening in ("{", "[") or content_type == "application/json" or content_type.endswith("+json"):
        if opening not in ("{", "["):
            raise HTTPException(
                status_code=400, detail="That address says it is JSON but did not return JSON."
            )
        try:
            rows, truncated = parse_channel_json(text, final)
        except ValueError:
            raise HTTPException(
                status_code=400, detail="That feed is not valid JSON, so its channels could not be read."
            ) from None
        rows = _iptv_enrich(rows, final)
        if not rows:
            raise HTTPException(
                status_code=400,
                detail="That feed lists no channels — nothing in it names a stream address.",
            )
        return rows, truncated

    rows, truncated = parse_m3u(text, final)
    if not rows:
        if "#EXTM3U" in text.upper():
            raise HTTPException(
                status_code=400, detail="That playlist is empty — it lists no channels."
            )
        raise HTTPException(status_code=400, detail="That link is not a playlist of channels.")
    return rows, truncated


@app.post("/api/channels")
def channels(payload: ChannelRequest) -> dict:
    """Read an .m3u/.m3u8 playlist into a channel list.

    The streams play from their own URLs, so nothing is downloaded and nothing
    joins the library — this only reads the list itself.
    """
    link = payload.url.strip()
    with CHANNELS_LOCK:
        saved = load_channel_lists()
    if any(row["locked"] and row["url"] == link for row in saved):
        raise HTTPException(
            status_code=403,
            detail="That list is locked. Enter your PIN to unlock it first.",
        )
    rows, truncated = _read_channels(link)
    # Reading the list is what makes its streams fetchable from here.
    for row in rows:
        _allow_stream(row["url"])
    return {"url": link, "count": len(rows), "truncated": truncated, "channels": rows}


class FeedHeaderSet(BaseModel):
    url: str
    text: str = ""


class FeedHeaderRemove(BaseModel):
    url: str


@app.get("/api/channels/feed-headers")
def get_feed_headers(u: str = "") -> dict:
    """The header names saved for a feed — never the values, so a page that is
    not meant to hold the token cannot read it back."""
    key, headers = feed_header_entry(u)
    return {"url": u, "key": key, "names": sorted(headers)}


@app.post("/api/channels/feed-headers")
def set_feed_headers(payload: FeedHeaderSet) -> dict:
    """Keep the headers a feed's API asks for, and send them with it from now on."""
    link = payload.url.strip()
    if not link.startswith(("http://", "https://")):
        raise HTTPException(
            status_code=400, detail="Paste the feed's address first, then add its headers."
        )
    headers = parse_feed_headers(payload.text)
    if not headers:
        raise HTTPException(
            status_code=400, detail="Nothing to save — write each header as Name: value."
        )
    with FEED_HEADERS_LOCK:
        feeds = load_feed_headers()
        feeds[link] = headers
        save_feed_headers(feeds)
    return {"url": link, "names": sorted(headers)}


@app.post("/api/channels/feed-headers/remove")
def remove_feed_headers(payload: FeedHeaderRemove) -> dict:
    link = payload.url.strip()
    with FEED_HEADERS_LOCK:
        feeds = load_feed_headers()
        key = link if link in feeds else (urllib.parse.urlsplit(link).hostname or "")
        removed = feeds.pop(key, None) is not None
        if removed:
            save_feed_headers(feeds)
    return {"ok": True, "removed": removed}


class ProbeItem(BaseModel):
    url: str
    h: str = ""


class ChannelProbe(BaseModel):
    items: List[ProbeItem] = []
    urls: List[str] = []


PROBE_MAX = 60
PROBE_TIMEOUT = 5
PROBE_WORKERS = 10
# A stream that fails one of these ways may just have been busy, so it is asked
# once more before the row is called dead. "host not found" and an HTTP refusal
# are answers: asking again only makes the whole list check slower.
PROBE_RETRY = {"timed out", "refused", "cut off", "unreachable"}


def _answer_reason(exc: object) -> str:
    """A failed connection in words a channel row can show."""
    text = str(exc)
    if isinstance(exc, socket.gaierror) or "Name or service not known" in text or "nodename" in text:
        return "host not found"
    if "timed out" in text or "timeout" in text:
        return "timed out"
    if "refused" in text:
        return "refused"
    if isinstance(exc, ssl.SSLError) or "CERTIFICATE" in text or "SSL" in text:
        return "certificate"
    if "unreachable" in text or "Network is down" in text:
        return "unreachable"
    return "no connection"


def _stream_probe(url: str, headers: Optional[Dict[str, str]] = None) -> str:
    """Ask a stream for its first bytes: a dead one answers 403/404, a stream
    whose host is gone fails DNS, and a moved channel often returns a web page
    where the playlist should be. Cheap enough to run over a whole list.

    Returns "" when the stream answers, otherwise a short reason, so a row can
    tell a channel that is gone for good from one this network cannot reach.

    The headers are the ones the channel's own list asked for, because a stream
    that refuses a bare request is exactly the kind the relay can still play.
    Only addresses a list has named are checked, so the page cannot use the
    check to reach anything it likes."""
    if not url.startswith(("http://", "https://")):
        return "not a web address"
    if not _stream_allowed(url):
        return "not in this list"
    outgoing = {"User-Agent": STREAM_UA, "Accept": "*/*"}
    outgoing.update(headers or {})
    request = urllib.request.Request(url, headers=outgoing, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=PROBE_TIMEOUT) as response:
            head = response.read(2048)
    except urllib.error.HTTPError as exc:
        return f"HTTP {exc.code}"
    except urllib.error.URLError as exc:
        return _answer_reason(getattr(exc, "reason", exc))
    # A live stream that cuts off mid-chunk is a stream to skip, not a check to fail.
    except http.client.HTTPException:
        return "cut off"
    except ValueError:
        return "not a web address"
    except OSError as exc:
        return _answer_reason(exc)
    if head.lstrip()[:1] == b"<":
        return "a web page"
    return ""


def _stream_answers(url: str, headers: Optional[Dict[str, str]] = None) -> str:
    reason = _stream_probe(url, headers)
    if reason in PROBE_RETRY:
        reason = _stream_probe(url, headers)
    return reason


@app.post("/api/channels/probe")
def probe_channels(payload: ChannelProbe) -> dict:
    """Which of these streams answer right now.

    The check runs from this Mac, so it sees the same network, DNS and region
    limits the player does — a channel that fails here would fail on click.
    """
    wanted: List[tuple[str, Dict[str, str]]] = []
    seen = set()
    for item in payload.items:
        link = item.url.strip()
        if link and link not in seen:
            seen.add(link)
            wanted.append((link, _headers_from_token(item.h)))
    for raw in payload.urls:
        link = str(raw).strip()
        if link and link not in seen:
            seen.add(link)
            wanted.append((link, {}))
    wanted = wanted[:PROBE_MAX]
    results: dict = {}
    reasons: dict = {}
    if wanted:
        with ThreadPoolExecutor(max_workers=PROBE_WORKERS) as pool:
            answers = pool.map(lambda pair: _stream_answers(*pair), wanted)
            for (link, _headers), why in zip(wanted, answers):
                results[link] = not why
                if why:
                    reasons[link] = why
    return {"results": results, "reasons": reasons}


# The relay: streams fetched by this Mac and handed to the page, so a host that
# refuses the browser (a required Referer or user agent, a cross-origin block)
# can still play. hls.js needs to read the playlist itself, so the playlist and
# every address inside it are rewritten to come back here.

RELAY_TIMEOUT = 15
RELAY_CHUNK = 64 * 1024
RELAY_PLAYLIST_BYTES = 8 * 1024 * 1024
URI_ATTR = re.compile(r'URI="([^"]*)"')


def _relayed_link(link: str, token: str) -> str:
    _allow_stream(link)
    path = "/api/channels/stream?u=" + urllib.parse.quote(link, safe="")
    return path + ("&h=" + urllib.parse.quote(token, safe="") if token else "")


def _rewrite_playlist(text: str, base: str, token: str) -> str:
    """Point every address in a playlist back at the relay: the child playlists,
    the segments, the init sections and the AES keys alike."""
    lines: List[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            if 'URI="' in line:
                line = URI_ATTR.sub(
                    lambda hit: 'URI="%s"'
                    % _relayed_link(urllib.parse.urljoin(base, hit.group(1)), token),
                    line,
                )
            lines.append(line)
            continue
        lines.append(_relayed_link(urllib.parse.urljoin(base, line), token))
    return "\n".join(lines) + "\n"


@app.get("/api/channels/stream")
def channel_stream(request: Request) -> Response:
    """Fetch a stream — or one of its playlists, segments or keys — from here.

    The page asks for it on its own origin, which is what makes a stream the
    browser is not allowed to fetch directly playable through hls.js. The `h`
    token carries the headers the channel's list asked for; nothing else is
    forwarded, and the caller cannot name its own headers.

    The address must be one a playlist Linkgo read named, here or in a playlist
    it served: the page can ask for a stream, never for a host of its choosing.
    """
    target = (request.query_params.get("u") or "").strip()
    if urllib.parse.urlsplit(target).scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http(s) streams can be relayed.")
    if _stream_is_locked(target):
        raise HTTPException(
            status_code=403,
            detail="That channel belongs to a locked list. Enter your PIN to unlock it.",
        )
    if not _stream_allowed(target):
        raise HTTPException(
            status_code=403,
            detail="That address did not come from a playlist Linkgo has read.",
        )
    token = request.query_params.get("h") or ""
    headers = {"User-Agent": STREAM_UA, "Accept": "*/*"}
    headers.update(_headers_from_token(token))
    outgoing = urllib.request.Request(target, headers=headers)
    asked_range = request.headers.get("range")
    if asked_range:
        outgoing.add_header("Range", asked_range)
    try:
        upstream = urllib.request.urlopen(outgoing, timeout=RELAY_TIMEOUT)
    except urllib.error.HTTPError as exc:
        return Response(
            status_code=exc.code,
            content=f"The stream answered HTTP {exc.code}.\n",
            media_type="text/plain",
        )
    except (urllib.error.URLError, OSError, ValueError) as exc:
        return Response(
            status_code=502,
            content=f"The stream could not be reached: {exc}\n",
            media_type="text/plain",
        )

    head = upstream.read(2048)
    text_head = head.lstrip(b"\xef\xbb\xbf \t\r\n").upper()
    if text_head.startswith(b"#EXTM3U"):
        body = head + upstream.read(RELAY_PLAYLIST_BYTES)
        final = upstream.geturl()
        charset = upstream.headers.get_content_charset()
        upstream.close()
        text = _playlist_text(body, charset)
        return Response(
            _rewrite_playlist(text, final, token),
            media_type="application/vnd.apple.mpegurl",
            headers={"Cache-Control": "no-store"},
        )

    if not head:
        upstream.close()
        return Response(
            status_code=502, content="The stream sent nothing.\n", media_type="text/plain"
        )

    passthrough = {"Cache-Control": "no-store"}
    for name in ("Content-Range", "Accept-Ranges", "Content-Length", "Last-Modified", "ETag"):
        value = upstream.headers.get(name)
        if value:
            passthrough[name] = value

    def pipe():
        try:
            yield head
            for block in iter(lambda: upstream.read(RELAY_CHUNK), b""):
                yield block
        finally:
            upstream.close()

    return StreamingResponse(
        pipe(),
        status_code=getattr(upstream, "status", 200),
        headers=passthrough,
        media_type=upstream.headers.get_content_type(),
    )


# Saved playlists: the address, a name, and how many channels it had when read.

CHANNELS_PATH = Path.home() / "Library" / "Application Support" / "Linkgo" / "channels.json"
CHANNELS_LOCK = threading.Lock()
SAVED_LISTS_MAX = 50


class ChannelListCreate(BaseModel):
    name: str
    url: str


def load_channel_lists() -> List[dict]:
    try:
        data = json.loads(CHANNELS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = data.get("lists") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    clean: List[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()[:80]
        url = str(row.get("url") or "").strip()
        list_id = str(row.get("id") or "").strip()
        if not name or not url or not list_id:
            continue
        count = row.get("count")
        clean.append(
            {
                "id": list_id,
                "name": name,
                "url": url,
                "count": count if isinstance(count, int) and count >= 0 else 0,
                "locked": bool(row.get("locked")),
            }
        )
    return clean[:SAVED_LISTS_MAX]


def save_channel_lists(rows: List[dict]) -> None:
    CHANNELS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = CHANNELS_PATH.with_name("channels.tmp")
    temp.write_text(json.dumps({"lists": rows}, indent=2, ensure_ascii=False), encoding="utf-8")
    temp.replace(CHANNELS_PATH)


# Parental control: a saved list can be locked behind a four-digit PIN.
#
# The PIN lives in settings.json as a PBKDF2 hash, never as the digits. A locked
# list is not read, not indexed, not searched and none of its streams are
# served, so the lock covers what someone else at this Mac would otherwise find
# by clicking: the chip in the rail, its name in a search, and a favourite left
# behind from before the lock.

PARENTAL_ITERATIONS = 120_000
PARENTAL_READ_TIMEOUT = 6
PARENTAL_LOCK = threading.Lock()
PARENTAL_READY = threading.Event()
# The addresses each locked list names, so one of its streams is refused even
# when it was admitted before the lock, or reached through a favourite.
LOCKED_STREAMS: Dict[str, set] = {}
# Channels locked on their own, from whatever list they were found in: the same
# PIN, without locking the list. The set is the addresses, the file is the note
# of what they were called so the rail can count them.
LOCKED_CHANNEL_URLS: set = set()


def _settings_dict() -> dict:
    try:
        data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _pin_record() -> Optional[dict]:
    record = _settings_dict().get("parental_pin")
    if not isinstance(record, dict):
        return None
    salt = str(record.get("salt") or "")
    hashed = str(record.get("hash") or "")
    if len(salt) < 16 or not hashed:
        return None
    return {
        "salt": salt,
        "hash": hashed,
        "iterations": int(record.get("iterations") or PARENTAL_ITERATIONS),
    }


def _pin_hash(pin: str, salt: str, iterations: int) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", pin.encode("utf-8"), bytes.fromhex(salt), iterations
    ).hex()


def pin_is_set() -> bool:
    return _pin_record() is not None


def set_pin(pin: str) -> None:
    salt = secrets.token_hex(16)
    record = {
        "salt": salt,
        "hash": _pin_hash(pin, salt, PARENTAL_ITERATIONS),
        "iterations": PARENTAL_ITERATIONS,
    }
    with PARENTAL_LOCK:
        data = _settings_dict()
        data["parental_pin"] = record
        SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        SETTINGS_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")


def pin_matches(pin: str) -> bool:
    record = _pin_record()
    if record is None:
        return False
    return hmac.compare_digest(
        record["hash"], _pin_hash(pin, record["salt"], record["iterations"])
    )


def _clean_pin(pin: str) -> str:
    digits = "".join(char for char in str(pin or "") if char.isdigit())
    if len(digits) != 4:
        raise HTTPException(status_code=400, detail="A PIN is four digits.")
    return digits


def _forget_streams(keys: set) -> None:
    """Take a just-locked list out of the relay, so a stream already playing
    stops at its next segment instead of running on from the cache."""
    directories = {key.rsplit("/", 1)[0] + "/" for key in keys if "/" in key}
    with STREAM_ALLOWED_LOCK:
        for key in list(STREAM_ALLOWED):
            if key in keys or any(key.startswith(directory) for directory in directories):
                STREAM_ALLOWED.pop(key, None)


def _remember_locked_list(row: dict) -> None:
    """Learn what a locked list names, once, so its streams can be refused."""
    with SEARCH_LOCK:
        SEARCH_CACHE.pop(row["url"], None)
    try:
        channels, _truncated = _read_channels(row["url"], timeout=PARENTAL_READ_TIMEOUT)
    except HTTPException:
        return
    keys = {_stream_key(channel["url"]) for channel in channels}
    with PARENTAL_LOCK:
        LOCKED_STREAMS[row["id"]] = keys
    _forget_streams(keys)


def _load_locked_streams() -> None:
    """At start-up, remember what every locked list names.

    Runs in the background because the addresses are on the network, and a
    locked channel has to be refused before anyone can click it. A list that
    cannot be read this run stays unknown; the load, index, search and chip
    checks still hold.
    """
    try:
        with CHANNELS_LOCK:
            rows = [row for row in load_channel_lists() if row["locked"]]
        for row in rows:
            _remember_locked_list(row)
        with CHANNELS_LOCK:
            kept = [_stream_key(row["url"]) for row in load_locked_channels()]
        with PARENTAL_LOCK:
            LOCKED_CHANNEL_URLS.update(kept)
    finally:
        PARENTAL_READY.set()


def _stream_is_locked(link: str) -> bool:
    key = _stream_key(link)
    PARENTAL_READY.wait(PARENTAL_READ_TIMEOUT + 2)
    with PARENTAL_LOCK:
        if key in LOCKED_CHANNEL_URLS:
            return True
        return any(key in urls for urls in LOCKED_STREAMS.values())


@app.get("/api/channels/lists")
def channel_lists() -> dict:
    with CHANNELS_LOCK:
        rows = load_channel_lists()
    return {"lists": rows, "pinSet": pin_is_set()}


@app.post("/api/channels/lists")
def save_channel_list(payload: ChannelListCreate) -> dict:
    """Keep a playlist address under a name, reading it once to be sure it works."""
    name = payload.name.strip()[:80] or "Playlist"
    link = payload.url.strip()
    rows, _truncated = _read_channels(link)
    with CHANNELS_LOCK:
        saved = load_channel_lists()
        for row in saved:
            if row["url"] == link:
                row["name"] = name
                row["count"] = len(rows)
                break
        else:
            if len(saved) >= SAVED_LISTS_MAX:
                raise HTTPException(
                    status_code=400, detail=f"{SAVED_LISTS_MAX} saved lists is the limit."
                )
            saved.append(
                {
                    "id": uuid.uuid4().hex[:10],
                    "name": name,
                    "url": link,
                    "count": len(rows),
                }
            )
        save_channel_lists(saved)
    row = next(item for item in saved if item["url"] == link)
    return {"list": row, "count": len(rows)}


class ChannelListCount(BaseModel):
    count: int


@app.post("/api/channels/lists/{list_id}/count")
def refresh_channel_list_count(list_id: str, payload: ChannelListCount) -> dict:
    """A saved list can grow or shrink upstream; keep its chip honest."""
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        row = next((item for item in rows if item["id"] == list_id), None)
        if row is None:
            raise HTTPException(status_code=404, detail="That saved list is gone.")
        row["count"] = max(int(payload.count), 0)
        save_channel_lists(rows)
    return {"list": row}


@app.delete("/api/channels/lists/{list_id}")
def delete_channel_list(list_id: str) -> dict:
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        if not any(row["id"] == list_id for row in rows):
            raise HTTPException(status_code=404, detail="That saved list is gone.")
        save_channel_lists([row for row in rows if row["id"] != list_id])
    with PARENTAL_LOCK:
        LOCKED_STREAMS.pop(list_id, None)
    return {"ok": True}


class ListLock(BaseModel):
    pin: str = ""


class ListUnlock(BaseModel):
    pin: str = ""


@app.post("/api/channels/lists/{list_id}/lock")
def lock_channel_list(list_id: str, payload: ListLock) -> dict:
    """Lock one saved list behind the PIN: hidden, unreadable, unplayable.

    Locking is the safe direction, so it asks for nothing once a PIN exists;
    the first lock without one chooses it and that is the only time a lock asks
    for digits. Opening is the end that needs them. The list is read once here
    so its channels are known and can be refused from now on, including a
    favourite kept from before the lock.
    """
    with CHANNELS_LOCK:
        row = next((item for item in load_channel_lists() if item["id"] == list_id), None)
    if row is None:
        raise HTTPException(status_code=404, detail="That saved list is gone.")
    # Locking asks for the PIN once in a lifetime: the first lock chooses it, and
    # after that a padlock is one click. Opening is where the digits matter.
    if not pin_is_set():
        set_pin(_clean_pin(payload.pin))
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        row = next((item for item in rows if item["id"] == list_id), None)
        if row is None:
            raise HTTPException(status_code=404, detail="That saved list is gone.")
        row["locked"] = True
        save_channel_lists(rows)
    _remember_locked_list(row)
    return {"ok": True, "list": row, "pinSet": True}


class PinChange(BaseModel):
    current: str = ""
    next: str = ""


@app.post("/api/channels/lists/pin")
def change_pin(payload: PinChange) -> dict:
    """Set the PIN, or change it: the digits you have now buy you new ones.

    With no PIN yet there is nothing to prove, so this sets the first one. A
    forgotten PIN cannot be recovered here and that is on purpose — the file
    holds only a hash. The way back is "Forgot PIN?" in the app, which calls
    the reset below and opens everything.
    """
    if pin_is_set() and not pin_matches(_clean_pin(payload.current)):
        raise HTTPException(status_code=403, detail="That PIN is not right.")
    set_pin(_clean_pin(payload.next))
    return {"ok": True, "pinSet": True}


@app.post("/api/channels/pin/reset")
def reset_pin() -> dict:
    """Clear the PIN and open every lock, so a forgotten PIN is never a dead end.

    No digits are asked for: whoever is at this Mac can already read the files,
    which is the same reason the lock is a household curtain. The card that
    offers this says so before it runs.
    """
    with PARENTAL_LOCK:
        data = _settings_dict()
        data.pop("parental_pin", None)
        SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        SETTINGS_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        for row in rows:
            row["locked"] = False
        save_channel_lists(rows)
        save_locked_channels([])
    with PARENTAL_LOCK:
        LOCKED_STREAMS.clear()
        LOCKED_CHANNEL_URLS.clear()
    return {"ok": True, "pinSet": False}


# Locked channels live beside the saved lists, as addresses and the names they
# were shown under, so the count in the rail survives a restart without reading
# a single playlist.

LOCKED_CHANNELS_PATH = CHANNELS_PATH.with_name("locked_channels.json")
LOCKED_CHANNELS_MAX = 2000


def load_locked_channels() -> List[dict]:
    try:
        data = json.loads(LOCKED_CHANNELS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = data.get("channels") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    clean: List[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = str(row.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        clean.append(
            {
                "url": url,
                "name": str(row.get("name") or "").strip()[:80],
                "group": str(row.get("group") or "").strip()[:80],
            }
        )
    return clean[:LOCKED_CHANNELS_MAX]


def save_locked_channels(rows: List[dict]) -> None:
    LOCKED_CHANNELS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = LOCKED_CHANNELS_PATH.with_name("locked_channels.tmp")
    temp.write_text(
        json.dumps({"channels": rows}, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    temp.replace(LOCKED_CHANNELS_PATH)


class ChannelLock(BaseModel):
    url: str
    name: str = ""
    group: str = ""
    pin: str = ""


@app.get("/api/channels/locks")
def locked_channels() -> dict:
    """The channels locked on their own, in the order they were locked."""
    with CHANNELS_LOCK:
        rows = load_locked_channels()
    return {"channels": rows, "count": len(rows)}


@app.post("/api/channels/locks")
def lock_one_channel(payload: ChannelLock) -> dict:
    """Lock a single channel, from any list it was found in.

    The list stays open and the lock follows the address: the card leaves every
    grid it appears in, the search cannot return it, and the stream is refused
    until the PIN opens everything again.
    """
    link = payload.url.strip()
    if not link.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="A channel has to be a web stream.")
    if not pin_is_set():
        set_pin(_clean_pin(payload.pin))
    with CHANNELS_LOCK:
        rows = load_locked_channels()
        if not any(row["url"] == link for row in rows):
            if len(rows) >= LOCKED_CHANNELS_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"{LOCKED_CHANNELS_MAX} locked channels is the limit.",
                )
            rows.append(
                {
                    "url": link,
                    "name": payload.name.strip()[:80],
                    "group": payload.group.strip()[:80],
                }
            )
            save_locked_channels(rows)
    key = _stream_key(link)
    with PARENTAL_LOCK:
        LOCKED_CHANNEL_URLS.add(key)
    _forget_streams({key})
    return {"ok": True, "count": len(rows)}


class PinCheck(BaseModel):
    pin: str = ""


@app.post("/api/channels/lists/verify")
def verify_pin(payload: PinCheck) -> dict:
    """Check a PIN without changing anything: the panel of locks asks first."""
    if not pin_is_set():
        raise HTTPException(status_code=400, detail="No PIN is set yet, so nothing is locked.")
    if not pin_matches(_clean_pin(payload.pin)):
        raise HTTPException(status_code=403, detail="That PIN is not right.")
    return {"ok": True}


@app.post("/api/channels/lists/{list_id}/unlock")
def unlock_channel_list(list_id: str, payload: ListUnlock) -> dict:
    """Open one locked list, leaving the other locks where they are."""
    if pin_is_set() and not pin_matches(_clean_pin(payload.pin)):
        raise HTTPException(status_code=403, detail="That PIN is not right.")
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        row = next((item for item in rows if item["id"] == list_id), None)
        if row is None:
            raise HTTPException(status_code=404, detail="That saved list is gone.")
        row["locked"] = False
        save_channel_lists(rows)
    # Its channels are admitted again as soon as the list is read, so the set of
    # addresses to refuse goes with the lock.
    with PARENTAL_LOCK:
        LOCKED_STREAMS.pop(list_id, None)
    return {"list": row}


class ChannelUnlock(BaseModel):
    url: str
    pin: str = ""


@app.post("/api/channels/locks/remove")
def unlock_one_channel(payload: ChannelUnlock) -> dict:
    """Open one locked channel: the rest stay locked."""
    if pin_is_set() and not pin_matches(_clean_pin(payload.pin)):
        raise HTTPException(status_code=403, detail="That PIN is not right.")
    link = payload.url.strip()
    with CHANNELS_LOCK:
        rows = load_locked_channels()
        kept = [row for row in rows if row["url"] != link]
        if len(kept) != len(rows):
            save_locked_channels(kept)
    with PARENTAL_LOCK:
        LOCKED_CHANNEL_URLS.discard(_stream_key(link))
    return {"count": len(kept)}


@app.get("/api/channels/locked")
def channel_is_locked(u: str = "") -> dict:
    """Whether one address belongs to a locked list.

    The page asks this before it starts a channel, because a stream that answers
    the browser directly never passes through the relay — which is where the
    refusal otherwise lives.
    """
    return {"locked": _stream_is_locked(u.strip())}


@app.post("/api/channels/lists/unlock")
def unlock_channel_lists(payload: ListUnlock) -> dict:
    """One PIN opens every locked list: there is one PIN, so there is one door."""
    if not pin_is_set():
        raise HTTPException(status_code=400, detail="No PIN is set yet, so nothing is locked.")
    if not pin_matches(_clean_pin(payload.pin)):
        raise HTTPException(status_code=403, detail="That PIN is not right.")
    with CHANNELS_LOCK:
        rows = load_channel_lists()
        for row in rows:
            row["locked"] = False
        save_channel_lists(rows)
        save_locked_channels([])
    with PARENTAL_LOCK:
        LOCKED_STREAMS.clear()
        LOCKED_CHANNEL_URLS.clear()
    return {"lists": rows, "channels": 0}


# One search across the lists you have kept.
#
# A saved list is only a name and an address, so searching all of them means
# reading each one. They are read once and kept in memory for a while, and the
# search scans what was kept: a query then costs a string scan, not seven
# downloads, and a list you never opened can still be searched.

SEARCH_CACHE_TTL = 900
SEARCH_MAX = 500
SEARCH_CACHE: Dict[str, dict] = {}
SEARCH_LOCK = threading.Lock()


def _indexed_list(link: str) -> Optional[dict]:
    with SEARCH_LOCK:
        entry = SEARCH_CACHE.get(link)
        if entry and time.monotonic() - entry["at"] < SEARCH_CACHE_TTL:
            return entry
    return None


def _channel_matches(channel: dict, query: str) -> bool:
    if query in str(channel.get("name") or "").lower():
        return True
    return any(query in str(group).lower() for group in channel.get("groups") or [])


@app.post("/api/channels/index")
def index_channel_lists() -> dict:
    """Read every saved list once, so one search can look inside all of them.

    A list that will not read is reported and skipped: one address that has gone
    dead should not take the search down with it. Reading a list here is what a
    load does anyway, so its streams are admitted to the relay as usual.
    """
    with CHANNELS_LOCK:
        saved = load_channel_lists()
    # A locked list is not read at all, so its names never reach a search.
    lists: List[dict] = []
    for row in saved:
        if row["locked"]:
            continue
        entry = _indexed_list(row["url"])
        error = ""
        if entry is None:
            try:
                rows, _truncated = _read_channels(row["url"])
            except HTTPException as exc:
                error = str(exc.detail)
                rows = []
            if not error:
                entry = {
                    "name": row["name"],
                    "url": row["url"],
                    "rows": rows,
                    "at": time.monotonic(),
                }
                with SEARCH_LOCK:
                    SEARCH_CACHE[row["url"]] = entry
        lists.append(
            {
                "id": row["id"],
                "name": row["name"],
                "count": len(entry["rows"]) if entry else 0,
                "error": error,
            }
        )
    return {"lists": lists, "total": sum(item["count"] for item in lists)}


@app.get("/api/channels/search")
def search_channels(q: str = "", limit: int = SEARCH_MAX) -> dict:
    """Look for a channel in every saved list at once.

    Results carry the list they came from, and their addresses are admitted to
    the relay: each one belongs to a list you chose to keep, so a channel found
    in a list you have not opened this session still plays.
    """
    query = q.strip().lower()
    if not query:
        return {"query": "", "total": 0, "channels": [], "lists": []}
    limit = max(1, min(int(limit), SEARCH_MAX))
    with CHANNELS_LOCK:
        saved = load_channel_lists()
    saved = [row for row in saved if not row["locked"]]
    matches: List[dict] = []
    lists: List[dict] = []
    total = 0
    for row in saved:
        entry = _indexed_list(row["url"])
        found = 0
        if entry:
            for channel in entry["rows"]:
                if not _channel_matches(channel, query):
                    continue
                # A channel locked on its own is not a search result: the PIN
                # hides it, so its name must not come back from the index.
                if _stream_is_locked(channel["url"]):
                    continue
                found += 1
                total += 1
                if len(matches) < limit:
                    matches.append({**channel, "list": row["name"], "listId": row["id"]})
        lists.append(
            {
                "id": row["id"],
                "name": row["name"],
                "count": found,
                "indexed": bool(entry),
            }
        )
    for channel in matches:
        _allow_stream(channel["url"])
    return {"query": query, "total": total, "channels": matches, "lists": lists}


# Favourites: the channels you keep, in the order you keep them.
#
# A favourite is a note about a channel, not a copy of it. The stream address is
# the one the list gave, the headers token is what the relay needs to play it,
# and the name is only a label: renaming a favourite writes nothing but the
# label, so the stream, the list and every check behave exactly as before.

FAVORITES_PATH = CHANNELS_PATH.with_name("favorites.json")
FAVORITES_MAX = 500


class FavoriteCreate(BaseModel):
    url: str
    name: str = ""
    group: str = ""
    logo: str = ""
    h: str = ""


class FavoriteRename(BaseModel):
    name: str


class FavoriteOrder(BaseModel):
    ids: List[str] = []


def load_favorites() -> List[dict]:
    try:
        data = json.loads(FAVORITES_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = data.get("favorites") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    clean: List[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = str(row.get("url") or "").strip()
        fav_id = str(row.get("id") or "").strip()
        if not fav_id or not url.startswith(("http://", "https://")):
            continue
        clean.append(
            {
                "id": fav_id,
                "url": url,
                "name": str(row.get("name") or "").strip()[:80],
                "group": str(row.get("group") or "").strip()[:80],
                "logo": str(row.get("logo") or "").strip()[:400],
                "h": str(row.get("h") or "").strip()[:2000],
            }
        )
    return clean[:FAVORITES_MAX]


def save_favorites(rows: List[dict]) -> None:
    FAVORITES_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = FAVORITES_PATH.with_name("favorites.tmp")
    temp.write_text(json.dumps({"favorites": rows}, indent=2, ensure_ascii=False), encoding="utf-8")
    temp.replace(FAVORITES_PATH)


@app.get("/api/channels/favorites")
def channel_favorites() -> dict:
    """Your channels, in your order.

    Reading them also admits their addresses to the relay: each one came from a
    list you loaded, and you asked for it to be kept, so a favourite still plays
    through the relay after a restart without reading that list again.

    One kept from a locked list is neither admitted nor playable: it is marked,
    so the page can leave it out of My channels instead of offering a card that
    can only fail.
    """
    with CHANNELS_LOCK:
        rows = load_favorites()
    for row in rows:
        row["locked"] = _stream_is_locked(row["url"])
        if not row["locked"]:
            _allow_stream(row["url"])
    return {"favorites": rows}


@app.post("/api/channels/favorites")
def add_channel_favorite(payload: FavoriteCreate) -> dict:
    url = payload.url.strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="A favourite has to be a web stream.")
    _allow_stream(url)
    with CHANNELS_LOCK:
        rows = load_favorites()
        for row in rows:
            if row["url"] == url:
                return {"favorites": rows, "favorite": row}
        if len(rows) >= FAVORITES_MAX:
            raise HTTPException(
                status_code=400, detail=f"{FAVORITES_MAX} favourites is the limit."
            )
        row = {
            "id": uuid.uuid4().hex[:10],
            "url": url,
            "name": payload.name.strip()[:80] or url,
            "group": payload.group.strip()[:80],
            "logo": payload.logo.strip()[:400],
            "h": payload.h.strip()[:2000],
        }
        rows.append(row)
        save_favorites(rows)
    return {"favorites": rows, "favorite": row}


@app.patch("/api/channels/favorites/{fav_id}")
def rename_channel_favorite(fav_id: str, payload: FavoriteRename) -> dict:
    """Change the label only: the address, headers and group stay as they were."""
    name = payload.name.strip()[:80]
    with CHANNELS_LOCK:
        rows = load_favorites()
        row = next((item for item in rows if item["id"] == fav_id), None)
        if row is None:
            raise HTTPException(status_code=404, detail="That favourite is gone.")
        if not name:
            raise HTTPException(
                status_code=400, detail="A favourite needs a name — remove it instead."
            )
        row["name"] = name
        save_favorites(rows)
    return {"favorites": rows, "favorite": row}


@app.post("/api/channels/favorites/order")
def order_channel_favorites(payload: FavoriteOrder) -> dict:
    """Keep the order the page was given; ids it does not know are ignored."""
    with CHANNELS_LOCK:
        rows = load_favorites()
        by_id = {row["id"]: row for row in rows}
        ordered = [by_id[fav_id] for fav_id in payload.ids if fav_id in by_id]
        ordered += [row for row in rows if row["id"] not in {item["id"] for item in ordered}]
        save_favorites(ordered)
    return {"favorites": ordered}


@app.delete("/api/channels/favorites/{fav_id}")
def delete_channel_favorite(fav_id: str) -> dict:
    with CHANNELS_LOCK:
        rows = load_favorites()
        if not any(row["id"] == fav_id for row in rows):
            raise HTTPException(status_code=404, detail="That favourite is gone.")
        rows = [row for row in rows if row["id"] != fav_id]
        save_favorites(rows)
    return {"favorites": rows}


def _file_digest(path: Path, chunk: int = 1 << 20) -> Optional[str]:
    digest = hashlib.sha1()
    try:
        with path.open("rb") as handle:
            for block in iter(lambda: handle.read(chunk), b""):
                digest.update(block)
    except OSError:
        return None
    return digest.hexdigest()


@app.get("/api/duplicates")
def duplicates() -> dict:
    """Group library files that are the same audio: identical bytes first, then
    same title and length."""
    items = scan_library()
    groups: List[dict] = []
    claimed = set()

    by_digest: Dict[tuple, List[dict]] = {}
    for item in items:
        digest = _file_digest(MUSIC_ROOT / item["path"])
        if digest is None:
            continue
        by_digest.setdefault((item["size"], digest), []).append(item)
    for rows in by_digest.values():
        if len(rows) < 2:
            continue
        rows.sort(key=lambda row: (row["path"].count("/"), row["path"]))
        groups.append({"reason": "identical", "files": rows})
        claimed.update(row["path"] for row in rows)

    by_song: Dict[tuple, List[dict]] = {}
    for item in items:
        if item["path"] in claimed or item["kind"] != "audio":
            continue
        length = round(item["duration"] or 0)
        title = re.sub(r"[^a-z0-9]+", " ", (item["title"] or "").lower()).strip()
        if length <= 0 or not title:
            continue
        by_song.setdefault((title, length), []).append(item)
    for rows in by_song.values():
        if len(rows) < 2:
            continue
        rows.sort(key=lambda row: row["path"])
        groups.append({"reason": "similar", "files": rows})

    groups.sort(key=lambda group: -len(group["files"]))
    return {"groups": groups, "scanned": len(items)}


@app.post("/api/trash")
def trash_files(payload: TrashRequest) -> dict:
    """Move files to the macOS Trash, where they can still be recovered."""
    binning = Path.home() / ".Trash"
    binning.mkdir(parents=True, exist_ok=True)
    moved: List[str] = []
    for rel in payload.paths:
        target = safe_path(rel)
        if target == MUSIC_ROOT or not target.is_file():
            continue
        destination = binning / target.name
        counter = 2
        while destination.exists():
            destination = binning / f"{target.stem} {counter}{target.suffix}"
            counter += 1
        try:
            shutil.move(str(target), str(destination))
        except OSError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Could not move {target.name} to the Trash: {exc}",
            )
        with _cache_lock:
            _cache.pop(str(target), None)
        moved.append(target.name)
    return {"ok": True, "moved": moved}


@app.post("/api/record")
async def record_tab(request: Request) -> dict:
    """Save what a browser tab played: a tagged mp3, or an mp4 with the picture."""
    title = (request.query_params.get("title") or "").strip()
    artist = (request.query_params.get("artist") or "").strip()
    mode = "video" if request.query_params.get("mode") == "video" else "audio"
    body = await request.body()
    if len(body) < 4096:
        raise HTTPException(status_code=400, detail="That recording was empty.")
    limit = 1024 if mode == "video" else 300
    if len(body) > limit * 1024 * 1024:
        raise HTTPException(status_code=413, detail="That recording is too long.")

    title = title or f"Recording {time.strftime('%Y-%m-%d %H.%M')}"
    artist = artist or "Unknown artist"

    stem = _safe_stem(title)
    suffix = ".mp4" if mode == "video" else ".mp3"
    destination = MUSIC_ROOT / f"{stem}{suffix}"
    counter = 2
    while destination.exists():
        destination = MUSIC_ROOT / f"{stem} ({counter}){suffix}"
        counter += 1

    with tempfile.TemporaryDirectory(prefix="crate-record-") as work:
        source = Path(work) / "take.webm"
        source.write_bytes(body)
        converted = Path(work) / f"take{suffix}"
        ffmpeg = _ffmpeg_exe()
        if ffmpeg is None:
            raise HTTPException(status_code=503, detail=FFMPEG_HINT)
        if mode == "video":
            command = [
                str(ffmpeg), "-y", "-v", "error", "-i", str(source),
                # tab captures can be odd-sized, and h264 wants even dimensions
                "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                "-movflags", "+faststart", str(converted),
            ]
        else:
            command = [
                str(ffmpeg), "-y", "-v", "error", "-i", str(source),
                "-vn", "-c:a", "libmp3lame", "-q:a", "0", str(converted),
            ]
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
        )
        if result.returncode != 0 or not converted.exists():
            tail = (result.stderr or "").strip().splitlines()
            raise HTTPException(
                status_code=400,
                detail=tail[-1] if tail else "ffmpeg could not convert that recording.",
            )
        if mode == "video":
            if not _has_video_stream(converted):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "That take came through without a picture — Chrome only sent the tab's "
                        "sound. A DRM-protected player cannot be captured; otherwise try sharing "
                        "the whole screen instead of the tab."
                    ),
                )
            _write_tags(converted, {"title": title, "artist": artist})
        else:
            _tag_recording(converted, title, artist, None)
        shutil.move(str(converted), str(destination))

    return {
        "ok": True,
        "mode": mode,
        "path": str(destination.relative_to(MUSIC_ROOT.resolve())),
        "name": destination.name,
        "title": title,
        "artist": artist,
    }


@app.get("/api/downloads")
def downloads(limit: int = 30, offset: int = 0) -> dict:
    """Media sitting in ~/Downloads that is not in the library yet, newest first."""
    if not IMPORT_ROOT.exists():
        raise HTTPException(status_code=404, detail="There is no Downloads folder on this Mac.")
    known = {(Path(row["path"]).name, row["size"]) for row in scan_library()}
    found: List[dict] = []
    try:
        entries = list(IMPORT_ROOT.iterdir())
    except PermissionError:
        raise HTTPException(
            status_code=403,
            detail=
            "macOS is blocking access to your Downloads folder. Open System Settings › Privacy & "
            "Security › Files and Folders, switch Linkgo on, then open this panel again.",
        )
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"Could not read Downloads: {exc}")

    for path in entries:
        if path.name.startswith(".") or path.suffix.lower() not in MEDIA_EXT:
            continue
        try:
            if not path.is_file():
                continue
            stat = path.stat()
        except OSError:
            continue
        if stat.st_size == 0 or (path.name, stat.st_size) in known:
            continue
        found.append(
            {
                "name": path.name,
                "size": stat.st_size,
                "mtime": stat.st_mtime,
                "kind": "video" if path.suffix.lower() in VIDEO_EXT else "audio",
            }
        )

    found.sort(key=lambda row: row["mtime"], reverse=True)
    limit = max(1, min(limit, 500))
    offset = max(0, offset)
    return {"files": found[offset : offset + limit], "total": len(found), "offset": offset}


class ImportRequest(BaseModel):
    files: List[str] = []


@app.post("/api/import")
def import_from_downloads(payload: ImportRequest) -> dict:
    """Copy the chosen files from ~/Downloads into the library."""
    if not IMPORT_ROOT.exists():
        raise HTTPException(status_code=404, detail="There is no Downloads folder on this Mac.")

    wanted: List[str] = []
    for name in payload.files:
        clean = (name or "").strip()
        if not clean or clean in wanted:
            continue
        if "/" in clean or "\\" in clean or clean.startswith("."):
            continue
        if Path(clean).suffix.lower() not in MEDIA_EXT:
            continue
        wanted.append(clean)
    if not wanted:
        raise HTTPException(status_code=400, detail="Pick at least one file to import.")
    if len(wanted) > 20:
        raise HTTPException(status_code=400, detail="20 files at a time, please.")

    imported: List[dict] = []
    skipped = 0
    for name in wanted:
        source = IMPORT_ROOT / name
        try:
            if not source.is_file():
                skipped += 1
                continue
            size = source.stat().st_size
        except OSError:
            skipped += 1
            continue
        if size == 0:
            skipped += 1
            continue

        destination = MUSIC_ROOT / name
        counter = 2
        while destination.exists():
            try:
                if destination.stat().st_size == size:
                    destination = None  # already in the library
                    break
            except OSError:
                pass
            destination = MUSIC_ROOT / f"{Path(name).stem} ({counter}){Path(name).suffix}"
            counter += 1
        if destination is None:
            skipped += 1
            continue

        try:
            shutil.copy2(source, destination)
        except OSError:
            skipped += 1
            continue
        imported.append({"from": name, "to": destination.name})

    return {"imported": imported, "skipped": skipped}


@app.post("/api/jobs")
def create_jobs(payload: AddRequest) -> dict:
    mode = payload.mode if payload.mode in ("video", "images") else "audio"
    clean: List[str] = []
    for raw in payload.urls:
        url = (raw or "").strip()
        if not url or not re.match(r"^https?://", url, re.I):
            continue
        if url not in clean:
            clean.append(url)
    if not clean:
        raise HTTPException(status_code=400, detail="Paste a link that starts with http:// or https://")
    if len(clean) > 20:
        raise HTTPException(status_code=400, detail="20 links at a time, please.")

    created = []
    with JOBS_LOCK:
        for url in clean:
            kind = "gallery" if mode == "images" else detect_kind(url)
            job = Job(id=uuid.uuid4().hex[:12], url=url, mode=mode, kind=kind)
            JOBS[job.id] = job
            WORK_QUEUE.put(job)
            created.append(job.public())
    return {"jobs": created}


@app.get("/api/jobs")
def list_jobs() -> dict:
    with JOBS_LOCK:
        jobs = sorted(JOBS.values(), key=lambda job: job.created)
    return {"ui": UI_VERSION, "jobs": [job.public() for job in jobs]}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That download is already gone.")
    if job.status == "running" and job.proc is not None:
        job.proc.terminate()
        job.status = "cancelled"
        job.line = "Cancelled"
        job.finished = time.time()
        return {"ok": True}
    if job.status == "queued":
        job.status = "cancelled"
        job.line = "Cancelled"
        job.finished = time.time()
        return {"ok": True}
    raise HTTPException(status_code=409, detail="That download already finished.")


@app.delete("/api/jobs/{job_id}")
def forget_job(job_id: str) -> dict:
    with JOBS_LOCK:
        JOBS.pop(job_id, None)
    return {"ok": True}


@app.post("/api/rename")
def rename(payload: RenameRequest) -> dict:
    """Write the tags and, if asked, the file name. Keeps the old state for undo."""
    global LAST_EDIT
    target = safe_path(payload.path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="That file is not in the music folder any more.")

    title = " ".join(payload.title.split())
    if not title:
        raise HTTPException(status_code=400, detail="Give the track a title.")
    if len(title) > 200:
        raise HTTPException(status_code=400, detail="That title is too long.")

    fields = {"title": title}
    for key in ("artist", "album"):
        raw = getattr(payload, key)
        if raw is None:
            continue
        value = " ".join(raw.split())
        if len(value) > 200:
            raise HTTPException(status_code=400, detail=f"That {key} is too long.")
        fields[key] = value
    if payload.year is not None:
        year = payload.year.strip()
        if year and not re.fullmatch(r"\d{1,4}", year):
            raise HTTPException(status_code=400, detail="The year should be digits, like 2024.")
        fields["year"] = year
    if payload.track is not None:
        track = payload.track.strip()
        if track and not re.fullmatch(r"\d{1,3}(/\d{1,3})?", track):
            raise HTTPException(status_code=400, detail="The track number should look like 3 or 3/12.")
        fields["track"] = track

    destination = target.with_name(_clean_file_name(payload.filename or target.name, target))
    if destination != target and destination.exists():
        raise HTTPException(
            status_code=409,
            detail=f"There is already a file called {destination.name}.",
        )

    previous = _read_tags(target)
    before = {key: previous[key] or "" for key in TAG_KEYS}
    stored = _raw_tags(target)
    cover_before = _cover_bytes(target)
    changed = {key: value for key, value in fields.items() if value != before.get(key, "")}
    if changed:
        problem = _write_tags(target, changed)
        if problem:
            raise HTTPException(status_code=400, detail=problem)

    if destination != target:
        try:
            target.rename(destination)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"Could not rename the file: {exc}")

    with _cache_lock:
        _cache.pop(str(target), None)
        _cache.pop(str(destination), None)

    if changed or destination != target:
        with UNDO_LOCK:
            LAST_EDIT = {
                "path_before": str(target),
                "path_after": str(destination),
                "tags": stored,
                "cover": cover_before,
                "cover_touched": False,
                "title": before["title"] or destination.stem,
            }

    written = _read_tags(destination)
    with UNDO_LOCK:
        available = LAST_EDIT is not None
    return {
        "ok": True,
        "path": str(destination.relative_to(MUSIC_ROOT.resolve())),
        "name": destination.name,
        "title": title,
        "artist": written["artist"] or "",
        "album": written["album"] or "",
        "year": written["year"] or "",
        "track": written["track"] or "",
        "retitled": bool(changed),
        "renamed": destination != target,
        "undo": available,
    }


# --------------------------------------------------------------------------- #
# lyrics
# --------------------------------------------------------------------------- #

LRCLIB_API = "https://lrclib.net/api"
LRCLIB_UA = "Linkgo (https://github.com/mmerghani/linkgo)"
LYRICS_CACHE = Path.home() / "Library" / "Application Support" / "Linkgo" / "lyrics"
LRC_LINE_RE = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")


def _lrclib(path: str):
    request = urllib.request.Request(f"{LRCLIB_API}{path}", headers={"User-Agent": LRCLIB_UA})
    with urllib.request.urlopen(request, timeout=8) as response:
        return json.loads(response.read())


TITLE_NOISE_RE = re.compile(
    r"\s*[\(\[][^\)\]]*\b(?:official|video|audio|lyric|lyrics|hd|hq|remaster(?:ed)?|"
    r"visuali[sz]er|live|mv|m\/v)\b[^\)\]]*[\)\]]",
    re.I,
)
ARTIST_PREFIX_RE = re.compile(r"^\s*(?P<who>.+?)\s+[-–—]\s+(?P<what>.+)$")


def _tidy(text: str) -> str:
    """Lowercase words only, so "Joe - I Wanna Know" and "i wanna know" compare."""
    return re.sub(r"[^0-9a-z]+", " ", (text or "").casefold()).strip()


def _title_candidates(artist: str, title: str) -> List[str]:
    """The title as tagged, minus an "Artist - " prefix and (Official Video) noise.

    Downloads often carry the whole YouTube title in the tag, which LRCLIB does
    not index that way: "Joe - I Wanna Know" has to be asked for as "I Wanna Know".
    """
    out: List[str] = []

    def add(value: str) -> None:
        value = (value or "").strip(" -–—")
        if value and value not in out:
            out.append(value)

    add(title)
    prefix = ARTIST_PREFIX_RE.match(title or "")
    if prefix and artist and _tidy(prefix.group("who")) == _tidy(artist):
        add(prefix.group("what"))
    add(TITLE_NOISE_RE.sub("", title or ""))
    if prefix:
        add(TITLE_NOISE_RE.sub("", prefix.group("what")))
    return out


def _closest(rows, titles: List[str], duration: float):
    """Best row from a search: right title first, then closest length."""
    if not isinstance(rows, list):
        return None
    wanted = {_tidy(name) for name in titles}
    best = None
    best_key = None
    for row in rows:
        if not isinstance(row, dict):
            continue
        delta = abs((row.get("duration") or 0) - (duration or 0))
        if duration and delta > 15:
            continue
        key = (0 if _tidy(row.get("trackName") or "") in wanted else 1, delta)
        if best_key is None or key < best_key:
            best, best_key = row, key
    return best


def _lrclib_lookup(artist: str, title: str, duration: float):
    """Ask LRCLIB for this track: exact first, then searches with cleaned titles."""
    titles = _title_candidates(artist, title)

    for candidate in titles:
        query = urllib.parse.urlencode(
            {"artist_name": artist, "track_name": candidate, "duration": int(round(duration or 0))}
        )
        try:
            record = _lrclib(f"/get?{query}")
            if isinstance(record, dict):
                return record
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                raise

    for candidate in titles:
        search = urllib.parse.urlencode({"artist_name": artist, "track_name": candidate})
        best = _closest(_lrclib(f"/search?{search}"), titles, duration)
        if best:
            return best

    # Last resort: free text, for files whose artist tag is wrong or missing a
    # credit, so the artist match above could never succeed.
    for candidate in titles[:2]:
        free = urllib.parse.urlencode({"q": f"{artist} {candidate}".strip()})
        best = _closest(_lrclib(f"/search?{free}"), titles, duration)
        if best:
            return best
    return None


def _parse_lyricsfile(text: str) -> List[dict]:
    """LRCLIB's Lyricsfile YAML, which is where word-level timings live.

    Returns [{time, text, words: [{time, text}]}]; lines that carry no word
    timings keep an empty list and are highlighted a line at a time.
    """
    if not text.strip():
        return []
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError:
        return []
    rows = data.get("lines") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []

    lines: List[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        start = row.get("start_ms")
        label = row.get("text")
        if not isinstance(start, (int, float)) or not isinstance(label, str):
            continue
        words: List[dict] = []
        for word in row.get("words") or []:
            if not isinstance(word, dict):
                continue
            at = word.get("start_ms")
            piece = word.get("text")
            if not isinstance(at, (int, float)) or not isinstance(piece, str) or not piece:
                continue
            entry = {"time": round(at / 1000, 2), "text": piece}
            end = word.get("end_ms")
            if isinstance(end, (int, float)):
                entry["end"] = round(end / 1000, 2)
            words.append(entry)
        if label.strip() or words:
            lines.append({"time": round(start / 1000, 2), "text": label.strip(), "words": words})
    lines.sort(key=lambda line: line["time"])
    return lines


def _parse_lrc(text: str) -> List[dict]:
    """Turn an LRC file into [{time, text}], sorted by time."""
    lines: List[dict] = []
    for raw in text.splitlines():
        stamps = list(LRC_LINE_RE.finditer(raw))
        if not stamps:
            continue
        words = raw[stamps[-1].end() :].strip()
        for stamp in stamps:
            seconds = int(stamp.group(1)) * 60 + float(stamp.group(2))
            lines.append({"time": round(seconds, 2), "text": words})
    lines.sort(key=lambda row: row["time"])
    return lines


@app.get("/api/lyrics")
def lyrics(path: str, refresh: bool = False) -> dict:
    """Time-synced lyrics from LRCLIB, cached on disk so repeats work offline.

    refresh=true ignores the cached answer (including a cached "not found") and
    asks LRCLIB again — for a track that was published after the first lookup.
    """
    target = safe_path(path)
    info = _read_tags(target)
    title = (info["title"] or target.stem).strip()
    artist = (info["artist"] or "").strip()
    duration = info["duration"] or 0
    if not artist:
        return {"found": False, "reason": "no-artist"}

    # v2 records carry word timings; older cached answers are line-only, so they
    # are left behind rather than reused.
    key = hashlib.sha1(f"v2|{artist}|{title}|{int(duration)}".encode()).hexdigest()
    cache_file = LYRICS_CACHE / f"{key}.json"
    if cache_file.exists() and not refresh:
        try:
            return json.loads(cache_file.read_text())
        except Exception:
            pass

    try:
        record = _lrclib_lookup(artist, title, duration)
    except Exception:
        return {"found": False, "reason": "offline"}

    if not record:
        result: dict = {"found": False, "reason": "missing"}
    else:
        file_lines = _parse_lyricsfile(record.get("lyricsfile") or "")
        word_sync = any(line["words"] for line in file_lines)
        synced = file_lines if word_sync else _parse_lrc(record.get("syncedLyrics") or "")
        result = {
            "found": True,
            "synced": bool(synced),
            "wordSync": word_sync,
            "lines": synced,
            "plain": (record.get("plainLyrics") or "").strip(),
            "source": "LRCLIB",
            "title": record.get("trackName") or title,
            "artist": record.get("artistName") or artist,
        }

    try:
        LYRICS_CACHE.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(result))
    except Exception:
        pass
    return result


def _file_response(target: Path, request: Request) -> Response:
    """The bytes of a file, with the range handling that lets a phone seek."""
    total = target.stat().st_size
    media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    header = request.headers.get("range")

    if header:
        match = RANGE_RE.match(header)
        if match:
            start_raw, end_raw = match.groups()
            if start_raw:
                start = int(start_raw)
                end = int(end_raw) if end_raw else total - 1
            else:
                length = int(end_raw or 0)
                start = max(total - length, 0)
                end = total - 1
            end = min(end, total - 1)
            if start > end or start >= total:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{total}"})
            span = end - start + 1
            handle = open(target, "rb")
            handle.seek(start)

            def chunks():
                with handle:
                    left = span
                    while left > 0:
                        block = handle.read(min(65536, left))
                        if not block:
                            break
                        left -= len(block)
                        yield block

            return StreamingResponse(
                chunks(),
                status_code=206,
                media_type=media_type,
                headers={
                    "Content-Range": f"bytes {start}-{end}/{total}",
                    "Content-Length": str(span),
                    "Accept-Ranges": "bytes",
                },
            )

    return FileResponse(target, media_type=media_type, headers={"Accept-Ranges": "bytes"})


@app.get("/api/stream")
def stream(path: str, request: Request) -> Response:
    target = safe_path(path)
    if target == MUSIC_ROOT:
        raise HTTPException(status_code=400, detail="Pick a file to play.")
    return _file_response(target, request)


@app.get("/api/cover")
def cover(path: str) -> Response:
    target = safe_path(path)
    found = _cover_bytes(target)
    if not found and target.suffix.lower() in VIDEO_EXT:
        frame = _frame_cover(target)
        if frame:
            return Response(
                content=frame,
                media_type="image/jpeg",
                headers={"Cache-Control": "private, max-age=600"},
            )
    if not found:
        raise HTTPException(status_code=404, detail="No cover art in that file.")
    data, media_type = found
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=600"},
    )


@app.post("/api/cover")
async def set_cover(path: str, request: Request) -> dict:
    """Replace the artwork of one file with the PNG or JPEG in the request body."""
    target = safe_path(path)
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="No image was sent.")
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Cover images must be under 8 MB.")
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        mime = "image/png"
    elif data[:3] == b"\xff\xd8\xff":
        mime = "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Use a PNG or JPEG image for the cover.")

    problem = _write_tags(target, {}, cover=(data, mime))
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    with _cache_lock:
        _cache.pop(str(target), None)
    with UNDO_LOCK:
        if LAST_EDIT and LAST_EDIT.get("path_after") == str(target):
            LAST_EDIT["cover_touched"] = True
    return {"ok": True}


@app.get("/api/undo")
def undo_status() -> dict:
    with UNDO_LOCK:
        snapshot = LAST_EDIT
    return {"available": bool(snapshot), "title": (snapshot or {}).get("title", "")}


@app.post("/api/undo")
def undo_edit() -> dict:
    """Put back the tags, cover and file name from before the last edit."""
    global LAST_EDIT
    with UNDO_LOCK:
        snapshot = LAST_EDIT
        LAST_EDIT = None
    if not snapshot:
        raise HTTPException(status_code=404, detail="There is nothing to undo.")

    try:
        relative = Path(snapshot["path_after"]).relative_to(MUSIC_ROOT.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="That file is outside the music folder.")
    target = safe_path(str(relative))

    touched = bool(snapshot["cover_touched"])
    problem = _write_tags(
        target,
        dict(snapshot["tags"]),
        cover=snapshot["cover"] if touched else None,
        drop_cover=touched and not snapshot["cover"],
    )
    if problem:
        raise HTTPException(status_code=400, detail=problem)

    wanted = Path(snapshot["path_before"])
    if wanted.name != target.name:
        candidate = target.with_name(wanted.name)
        if candidate.exists():
            raise HTTPException(
                status_code=409,
                detail=f"There is already a file called {candidate.name}.",
            )
        try:
            target.rename(candidate)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"Could not rename the file back: {exc}")
        target = candidate

    with _cache_lock:
        _cache.pop(snapshot["path_after"], None)
        _cache.pop(str(target), None)
    return {
        "ok": True,
        "path": str(target.relative_to(MUSIC_ROOT.resolve())),
        "title": snapshot["title"],
    }


@app.post("/api/reveal")
def reveal(payload: RevealRequest) -> dict:
    target = safe_path(payload.path)
    if sys.platform != "darwin":
        return {"ok": False, "detail": f"Revealing is wired for macOS; the folder is {target}"}
    command = ["open", "-R", str(target)] if target.is_file() else ["open", str(target)]
    try:
        subprocess.run(command, check=False)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "path": str(target)}


@app.get("/api/images")
def images() -> dict:
    """The pictures Images mode has saved, newest first."""
    root = IMAGES_ROOT.resolve()
    rows: List[dict] = []
    for text in _scan_images():
        path = Path(text)
        try:
            stat = path.stat()
            rel = str(path.relative_to(root))
        except (OSError, ValueError):
            continue
        rows.append(
            {
                "path": rel,
                "name": path.name,
                "added": stat.st_mtime,
                "size": stat.st_size,
            }
        )
    # Newest post first; within one second the numbered names keep a carousel in order.
    # Newest post first. gallery-dl writes one post's files back to back, so a
    # small gap in their times marks the next post; within a post the numbered
    # names keep the carousel in the order it was posted.
    rows.sort(key=lambda row: row["added"], reverse=True)
    ordered: List[dict] = []
    batch: List[dict] = []
    for row in rows:
        if batch and batch[-1]["added"] - row["added"] > 60:
            ordered.extend(sorted(batch, key=lambda item: item["name"]))
            batch = []
        batch.append(row)
    if batch:
        ordered.extend(sorted(batch, key=lambda item: item["name"]))
    return {"root": str(IMAGES_ROOT), "images": ordered[:500], "total": len(ordered)}


@app.get("/api/image")
def image(path: str = "") -> FileResponse:
    target = image_path(path)
    if target.suffix.lower() not in IMAGE_EXT:
        raise HTTPException(status_code=400, detail="That file is not a picture.")
    return FileResponse(target, headers={"Cache-Control": "no-store"})


@app.post("/api/images/trash")
def trash_image(payload: RevealRequest) -> dict:
    """Move one saved picture to the macOS Trash, where it can be recovered."""
    target = image_path(payload.path)
    binning = Path.home() / ".Trash"
    binning.mkdir(parents=True, exist_ok=True)
    destination = binning / target.name
    counter = 2
    while destination.exists():
        destination = binning / f"{target.stem} {counter}{target.suffix}"
        counter += 1
    try:
        shutil.move(str(target), str(destination))
    except OSError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not move {target.name} to the Trash: {exc}",
        )
    return {"ok": True, "moved": target.name}


@app.post("/api/images/reveal")
def reveal_images(payload: Optional[RevealRequest] = None) -> dict:
    """Open the images folder, or one picture in it, in Finder."""
    target = IMAGES_ROOT
    if payload is not None and payload.path:
        target = image_path(payload.path)
    else:
        IMAGES_ROOT.mkdir(parents=True, exist_ok=True)
    if sys.platform != "darwin":
        return {"ok": False, "detail": f"Revealing is wired for macOS; the folder is {target}"}
    command = ["open", "-R", str(target)] if target.is_file() else ["open", str(target)]
    try:
        subprocess.run(command, check=False)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "path": str(target)}


# ------------------------------------------------------------------ convert
#
# Turn a sound, video or picture into another format with the FFmpeg that
# already does the downloads. The page sends the file to this Mac, FFmpeg works
# in a temporary folder and the result lands in ~/Music (sound and video) or in
# the Images folder (pictures), so every other tab can use it.

CONVERT_AUDIO_EXT = AUDIO_EXT | {".m4b", ".wma", ".caf", ".aif", ".amr", ".ape"}
CONVERT_VIDEO_EXT = VIDEO_EXT | {".avi", ".flv", ".ts", ".3gp", ".wmv", ".mpg", ".mpeg", ".m2ts"}
CONVERT_IMAGE_EXT = IMAGE_EXT | {".bmp", ".tif", ".tiff"}
CONVERT_LIMIT = 4 * 1024 * 1024 * 1024
# Two conversions of the same name must not pick the same free name at once.
CONVERT_LOCK = threading.Lock()

# Audio from a sound or a video. -vn drops the picture and any cover art.
CONVERT_AUDIO_ARGS = {
    "mp3": ["-vn", "-map", "0:a:0?", "-c:a", "libmp3lame", "-q:a", "2"],
    "wav": ["-vn", "-map", "0:a:0?", "-c:a", "pcm_s16le"],
    "flac": ["-vn", "-map", "0:a:0?", "-c:a", "flac"],
    "m4a": ["-vn", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "192k", "-f", "ipod"],
    "ogg": ["-vn", "-map", "0:a:0?", "-c:a", "libvorbis", "-q:a", "5"],
    "opus": ["-vn", "-map", "0:a:0?", "-c:a", "libopus", "-b:a", "128k"],
    "aiff": ["-vn", "-map", "0:a:0?", "-c:a", "pcm_s16be"],
}

# The first picture and the first sound only: subtitles and extra tracks are
# dropped rather than making the MP4/MOV/MKV muxer refuse a codec it cannot
# carry. Odd widths and heights are rounded down, because yuv420p wants even.
CONVERT_EVEN = "scale=trunc(iw/2)*2:trunc(ih/2)*2"
CONVERT_H264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
CONVERT_AAC = ["-c:a", "aac", "-b:a", "192k"]
CONVERT_VIDEO_MAP = ["-map", "0:v:0?", "-map", "0:a:0?", "-sn", "-dn", "-vf", CONVERT_EVEN]
CONVERT_VIDEO_ARGS = {
    "mp4": CONVERT_VIDEO_MAP + CONVERT_H264 + CONVERT_AAC + ["-movflags", "+faststart"],
    "mov": CONVERT_VIDEO_MAP + CONVERT_H264 + CONVERT_AAC + ["-movflags", "+faststart"],
    "mkv": CONVERT_VIDEO_MAP + CONVERT_H264 + CONVERT_AAC,
    "webm": CONVERT_VIDEO_MAP + [
        "-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0",
        "-row-mt", "1", "-cpu-used", "4", "-c:a", "libopus", "-b:a", "128k",
    ],
    "avi": CONVERT_VIDEO_MAP + ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "libmp3lame", "-q:a", "4"],
}
CONVERT_GIF_FILTER = (
    "fps=12,scale='min(640,iw)':-2:flags=lanczos,"
    "split[s0][s1];[s0]palettegen=max_colors=256[p];[s1][p]paletteuse"
)

# Pictures keep their size; an animated picture gives its first frame.
CONVERT_IMAGE_ARGS = {
    "jpg": ["-map", "0:v:0?", "-frames:v", "1", "-q:v", "2"],
    "png": ["-map", "0:v:0?", "-frames:v", "1"],
    "webp": ["-map", "0:v:0?", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85"],
    "gif": ["-map", "0:v:0?", "-frames:v", "1", "-loop", "0"],
    "bmp": ["-map", "0:v:0?", "-frames:v", "1"],
    "tiff": ["-map", "0:v:0?", "-frames:v", "1"],
}

# A target is not offered when the file already has that format (.jpeg is a
# JPG, .tif a TIFF and .aif an AIFF), so the server refuses it the same way.
CONVERT_SAME = {
    "jpg": {".jpg", ".jpeg"},
    "tiff": {".tif", ".tiff"},
    "aiff": {".aif", ".aiff"},
}


def _convert_source_kind(name: str) -> Optional[str]:
    suffix = Path(name).suffix.lower()
    if suffix in CONVERT_AUDIO_EXT:
        return "audio"
    if suffix in CONVERT_VIDEO_EXT:
        return "video"
    if suffix in CONVERT_IMAGE_EXT:
        return "image"
    return None


def _convert_target_kind(target: str) -> Optional[str]:
    if target in CONVERT_AUDIO_ARGS:
        return "audio"
    if target in CONVERT_VIDEO_ARGS:
        return "video"
    if target in CONVERT_IMAGE_ARGS:
        return "image"
    return None


def _convert_args(source_kind: str, target: str) -> Optional[List[str]]:
    """FFmpeg's output arguments for this pair, or None when it is not allowed."""
    target_kind = _convert_target_kind(target)
    if target_kind is None:
        return None
    if target_kind == "audio" and source_kind in ("audio", "video"):
        return CONVERT_AUDIO_ARGS[target]
    if target_kind == "image" and source_kind == "image":
        return CONVERT_IMAGE_ARGS[target]
    if target_kind == "video" and source_kind == "video":
        return CONVERT_VIDEO_ARGS[target]
    if target == "gif" and source_kind == "video":
        return [
            "-map", "0:v:0?", "-vf", CONVERT_GIF_FILTER,
            "-loop", "0", "-an",
        ]
    return None


def _convert_error(stderr: str, source_kind: str, target_kind: str) -> str:
    """Turn FFmpeg's last words into something a person can act on."""
    text = (stderr or "").strip()
    if _looks_like_ffmpeg_error(text):
        return FFMPEG_HINT
    lowered = text.lower()
    if (
        "does not contain any stream" in lowered
        or "matches no streams" in lowered
        or "stream map '0:a" in lowered
    ):
        if target_kind == "audio":
            return "That file has no sound to save."
        return "That file has no picture to save."
    if not text:
        return "FFmpeg could not convert that file."
    if any(
        marker in lowered
        for marker in (
            "invalid data found",
            "moov atom not found",
            "could not find codec parameters",
            "end of file",
        )
    ):
        article = "an" if source_kind in ("audio", "image") else "a"
        return f"Linkgo could not read that file. It may be damaged, or not really {article} {source_kind} file."
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    last = lines[-1] if lines else "unknown FFmpeg error"
    return f"FFmpeg could not convert that file: {last[:240]}"


def _convert_destination(root: Path, stem: str, suffix: str) -> Path:
    """A free name in the target folder: weam.wav, then weam (2).wav."""
    root.mkdir(parents=True, exist_ok=True)
    base = _safe_stem(stem)
    candidate = root / f"{base}{suffix}"
    counter = 2
    while candidate.exists():
        candidate = root / f"{base} ({counter}){suffix}"
        counter += 1
    return candidate


# A running conversion is a job of its own: the page asks for it by id, gets
# progress and the time left, can cancel it, and collects the saved result.
# Finished jobs stay in memory for a few minutes so a late poll still finds them.
CONVERT_TTL = 15 * 60
CONVERT_JOBS_LOCK = threading.Lock()


@dataclass
class ConvertJob:
    id: str
    name: str
    stem: str
    target: str
    source_kind: str
    target_kind: str
    folder: Path
    source: Path
    args: List[str]
    duration: Optional[float] = None
    out_time: float = 0.0
    status: str = "running"  # running | done | error | cancelled
    progress: Optional[float] = None
    speed: Optional[float] = None
    eta: Optional[float] = None
    message: str = ""
    result: Optional[dict] = None
    created: float = field(default_factory=time.time)
    finished: Optional[float] = None
    proc: Optional[subprocess.Popen] = field(default=None, repr=False)
    cancel: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)


CONVERT_JOBS: Dict[str, ConvertJob] = {}


def _finish_convert(
    job: ConvertJob,
    status: str,
    message: str = "",
    *,
    progress: Optional[float] = None,
    speed: Optional[float] = None,
    eta: Optional[float] = None,
    result: Optional[dict] = None,
) -> None:
    """Set how a conversion ended and drop the numbers from while it ran."""
    with job.lock:
        job.status = status
        job.message = message
        job.progress = progress
        job.speed = speed
        job.eta = eta
        if result is not None:
            job.result = result
        job.finished = time.time()


def _convert_public(job: ConvertJob) -> dict:
    with job.lock:
        return {
            "id": job.id,
            "name": job.name,
            "target": job.target,
            "kind": job.target_kind,
            "status": job.status,
            "progress": round(job.progress, 3) if job.progress is not None else None,
            "speed": round(job.speed, 2) if job.speed else None,
            "eta": round(job.eta, 1) if job.eta is not None else None,
            "message": job.message,
            "result": job.result,
        }


def _prune_converts() -> None:
    """Forget finished conversions after a while; their files are already saved."""
    now = time.time()
    with CONVERT_JOBS_LOCK:
        stale = [
            job_id
            for job_id, job in CONVERT_JOBS.items()
            if job.status != "running" and job.finished is not None and now - job.finished > CONVERT_TTL
        ]
        for job_id in stale:
            CONVERT_JOBS.pop(job_id, None)


def _media_duration(path: Path) -> Optional[float]:
    """Length of a sound or video in seconds; None when FFprobe cannot tell."""
    ffprobe = _ffprobe_exe()
    if ffprobe is None:
        return None
    try:
        done = subprocess.run(
            [
                str(ffprobe), "-v", "error", "-show_entries", "format=duration",
                "-of", "csv=p=0", str(path),
            ],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    for line in (done.stdout or "").splitlines():
        try:
            value = float(line.strip())
        except ValueError:
            continue
        if value > 0:
            return value
    return None


_CONVERT_TIME_RE = re.compile(r"^(-?)(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$")


def _ffmpeg_time(text: str) -> Optional[float]:
    match = _CONVERT_TIME_RE.match(text.strip())
    if not match:
        return None
    sign, hours, minutes, seconds = match.groups()
    value = int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    return -value if sign else value


def _read_convert_progress(job: ConvertJob, proc: subprocess.Popen) -> None:
    """Read FFmpeg's -progress key=value lines and update the job."""
    out_time = 0.0
    speed: Optional[float] = None
    stream = proc.stdout
    if stream is None:
        return
    for raw in iter(stream.readline, ""):
        line = raw.strip()
        key, sep, value = line.partition("=")
        if not sep:
            continue
        if key in ("out_time_us", "out_time_ms"):
            # Both keys carry microseconds; out_time_us is the newer spelling.
            try:
                out_time = max(0.0, int(value) / 1_000_000.0)
            except ValueError:
                pass
        elif key == "out_time":
            parsed = _ffmpeg_time(value)
            if parsed is not None:
                out_time = max(0.0, parsed)
        elif key == "speed":
            try:
                speed = float(value.rstrip("x"))
            except ValueError:
                speed = None
        elif key == "progress":
            with job.lock:
                job.out_time = out_time
                if job.duration and job.duration > 0:
                    job.progress = min(0.99, max(0.0, out_time / job.duration))
                job.speed = speed if speed and speed > 0 else None
                if job.speed and job.duration and job.duration > 0:
                    job.eta = max(0.0, job.duration - out_time) / job.speed
                else:
                    job.eta = None


def _stop_convert_proc(proc: subprocess.Popen) -> None:
    """Ask a cancelled FFmpeg to close; kill it if it has not closed in five seconds."""
    if proc.poll() is None:
        try:
            proc.terminate()
        except OSError:
            return

    def kill() -> None:
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass

    timer = threading.Timer(5.0, kill)
    timer.daemon = True
    timer.start()


def _run_convert_job(job: ConvertJob, ffmpeg: Path, root: Path) -> None:
    """Run one FFmpeg conversion in the background and keep its job up to date."""
    converted = job.folder / f"output.{job.target}"
    stderr_path = job.folder / "ffmpeg-error.txt"
    command = [
        str(ffmpeg), "-y", "-v", "error", "-nostdin",
        "-progress", "pipe:1", "-nostats",
        "-i", str(job.source), *job.args, str(converted),
    ]
    try:
        with job.lock:
            cancelled = job.cancel
        returncode: Optional[int] = None
        if not cancelled:
            with stderr_path.open("wb") as stderr_file:
                try:
                    proc = subprocess.Popen(
                        command,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.PIPE,
                        stderr=stderr_file,
                        text=True,
                        errors="replace",
                        bufsize=1,
                    )
                except OSError as exc:
                    raise RuntimeError(f"Could not start FFmpeg: {exc}") from exc
                with job.lock:
                    job.proc = proc
                    late_cancel = job.cancel
                if late_cancel:
                    _stop_convert_proc(proc)
                _read_convert_progress(job, proc)
                returncode = proc.wait()
                if proc.stdout is not None:
                    proc.stdout.close()
        with job.lock:
            cancelled = job.cancel
            job.proc = None
        if cancelled:
            _finish_convert(job, "cancelled", "Cancelled.")
            return
        stderr_text = stderr_path.read_text(errors="replace") if stderr_path.exists() else ""
        if returncode != 0 or not converted.is_file() or converted.stat().st_size == 0:
            _finish_convert(job, "error", _convert_error(stderr_text, job.source_kind, job.target_kind))
            return
        try:
            with CONVERT_LOCK:
                destination = _convert_destination(root, job.stem, f".{job.target}")
                shutil.move(str(converted), str(destination))
        except OSError as exc:
            _finish_convert(job, "error", f"Could not save the converted file: {exc}")
            return
        _finish_convert(
            job,
            "done",
            progress=1.0,
            eta=0.0,
            result={
                "name": destination.name,
                "path": str(destination.relative_to(root)),
                "folder": "images" if job.target_kind == "image" else "music",
                "kind": job.target_kind,
                "source": job.name,
            },
        )
    except Exception as exc:
        _finish_convert(job, "error", f"FFmpeg could not convert that file: {exc}")
    finally:
        with job.lock:
            job.proc = None
        shutil.rmtree(job.folder, ignore_errors=True)


def _stop_converts() -> None:
    """Stop every running FFmpeg conversion and clean its temporary files.

    Called when Linkgo quits (and on normal server shutdown), so no FFmpeg is
    left working on its own after the window is gone.
    """
    with CONVERT_JOBS_LOCK:
        jobs = list(CONVERT_JOBS.values())
    running: List[ConvertJob] = []
    procs: List[subprocess.Popen] = []
    for job in jobs:
        proc = None
        with job.lock:
            if job.status == "running":
                job.cancel = True
                proc = job.proc
                running.append(job)
        if proc is not None:
            procs.append(proc)
            if proc.poll() is None:
                try:
                    proc.terminate()
                except OSError:
                    pass
    # Give FFmpeg a moment to close; kill any copy that does not.
    deadline = time.time() + 1.5
    for proc in procs:
        left = deadline - time.time()
        if proc.poll() is None and left > 0:
            try:
                proc.wait(timeout=left)
            except subprocess.TimeoutExpired:
                pass
    for proc in procs:
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
    for job in running:
        shutil.rmtree(job.folder, ignore_errors=True)


atexit.register(_stop_converts)


@app.post("/api/convert")
async def convert_file(
    file: UploadFile = File(...), target: str = Form(""), token: str = Form("")
) -> dict:
    """Accept one sound, video or picture and start converting it in the background."""
    _prune_converts()
    target = (target or "").strip().lower()
    original = Path((file.filename or "").replace("\\", "/")).name or "file"
    source_ext = Path(original).suffix.lower()
    source_kind = _convert_source_kind(original)
    if source_kind is None:
        raise HTTPException(
            status_code=400,
            detail="That file is not a sound, video or picture Linkgo can convert.",
        )
    target_kind = _convert_target_kind(target)
    args = _convert_args(source_kind, target)
    if target_kind is None or args is None:
        raise HTTPException(status_code=400, detail="That format cannot be made from this file.")
    if source_ext in CONVERT_SAME.get(target, {f".{target}"}):
        raise HTTPException(status_code=400, detail=f"That file is already {target.upper()}.")
    ffmpeg = _ffmpeg_exe()
    if ffmpeg is None:
        raise HTTPException(status_code=503, detail=FFMPEG_HINT)

    root = (IMAGES_ROOT if target_kind == "image" else MUSIC_ROOT).resolve()
    folder = Path(tempfile.mkdtemp(prefix="linkgo-convert-"))
    source = folder / f"input{source_ext}"
    # The page sends its own token for the job, so a Cancel pressed while the
    # upload is still being copied or probed can stop the job before it starts.
    job_id = token.strip().lower()
    if not re.fullmatch(r"[0-9a-f]{16,32}", job_id):
        job_id = uuid.uuid4().hex[:16]
    job = ConvertJob(
        id=job_id,
        name=original,
        stem=Path(original).stem,
        target=target,
        source_kind=source_kind,
        target_kind=target_kind,
        folder=folder,
        source=source,
        args=list(args),
        duration=None,
        progress=None,
    )
    with CONVERT_JOBS_LOCK:
        if job.id in CONVERT_JOBS:
            job.id = uuid.uuid4().hex[:16]
        CONVERT_JOBS[job.id] = job
    try:
        total = 0
        try:
            with source.open("wb") as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > CONVERT_LIMIT:
                        raise HTTPException(
                            status_code=413,
                            detail="That file is larger than 4 GB. Linkgo cannot convert it.",
                        )
                    out.write(chunk)
        finally:
            await file.close()
        if total == 0:
            raise HTTPException(status_code=400, detail="That file is empty.")
        if source_kind in ("audio", "video"):
            job.duration = await asyncio.to_thread(_media_duration, source)
        with job.lock:
            job.progress = 0.0 if job.duration else None
            cancelled = job.cancel
        if cancelled:
            _finish_convert(job, "cancelled", "Cancelled.")
            shutil.rmtree(folder, ignore_errors=True)
            return {"ok": False, "cancelled": True, "id": job.id}
    except BaseException:
        with CONVERT_JOBS_LOCK:
            if CONVERT_JOBS.get(job.id) is job:
                CONVERT_JOBS.pop(job.id, None)
        shutil.rmtree(folder, ignore_errors=True)
        raise

    threading.Thread(
        target=_run_convert_job,
        args=(job, ffmpeg, root),
        daemon=True,
        name=f"linkgo-convert-{job.id[:6]}",
    ).start()
    return {
        "ok": True,
        "id": job.id,
        "name": job.name,
        "target": job.target,
        "kind": job.target_kind,
        "folder": "images" if target_kind == "image" else "music",
        "duration": job.duration,
        "progress": job.progress,
    }


@app.get("/api/convert/{job_id}")
def convert_status(job_id: str) -> dict:
    """How far a conversion is: progress, speed, time left, or its result."""
    _prune_converts()
    job = CONVERT_JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That conversion is no longer running.")
    return _convert_public(job)


@app.post("/api/convert/{job_id}/cancel")
def convert_cancel(job_id: str) -> dict:
    """Stop one running conversion; FFmpeg gets five seconds, then it is killed."""
    job = CONVERT_JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That conversion is no longer running.")
    proc = None
    with job.lock:
        running = job.status == "running"
        if running:
            job.cancel = True
            job.message = "Cancelling…"
            proc = job.proc
    if proc is not None:
        _stop_convert_proc(proc)
    return {"ok": True, "id": job.id, "status": "running" if running else job.status}


@app.post("/api/shutdown")
def shutdown() -> dict:
    """Stop this local server — what the Quit Linkgo button calls."""

    def stop() -> None:
        time.sleep(0.4)  # let the response reach the browser first
        _stop_converts()
        time.sleep(0.15)
        os._exit(0)

    threading.Thread(target=stop, daemon=True).start()
    return {"ok": True}


# ------------------------------------------------------------------ watch
#
# YouTube inside Linkgo without saving anything. yt-dlp reads the video on this
# Mac and hands back a signed media address; the page asks this server for the
# bytes, so the phone receives an ordinary stream from one origin, range
# requests and all. The addresses expire after a few hours, so they are kept
# here for a while and resolved again when they go stale.

WATCH_CACHE: dict = {}
WATCH_CACHE_TTL = 3 * 60 * 60
WATCH_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.6 Safari/605.1.15"
)
WATCH_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
WATCH_LINK_RE = re.compile(
    r"(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^\s#]*&)?v=|shorts/|embed/|live/))"
    r"([A-Za-z0-9_-]{11})"
)


def watch_id(value: str) -> str:
    """The eleven-character id of a video, from an id or any YouTube address."""
    text = (value or "").strip()
    if WATCH_ID_RE.match(text):
        return text
    hit = WATCH_LINK_RE.search(text)
    if hit:
        return hit.group(1)
    raise HTTPException(status_code=400, detail="That is not a YouTube video.")


def _ytdlp_auth_args() -> List[str]:
    """YouTube now asks for a sign-in; use the cookies kept for Linkgo."""
    if COOKIES_FILE.exists():
        return ["--cookies", str(COOKIES_FILE)]
    return ["--cookies-from-browser", "safari"]


def _ytdlp_reason(text: str, fallback: str) -> str:
    """The last line yt-dlp wrote, in words a person can act on."""
    lines = [line for line in (text or "").splitlines() if line.strip()]
    reason = lines[-1].replace("ERROR: ", "") if lines else fallback
    if "Sign in to confirm" in reason:
        return "YouTube wants a sign-in. Open YouTube in Safari, sign in, then try again."
    if _looks_like_ffmpeg_error(reason):
        return FFMPEG_HINT
    if "Operation not permitted" in reason and "Cookies.binarycookies" in reason:
        return (
            "Linkgo cannot read Safari's cookies. Give Linkgo Full Disk Access in System "
            "Settings, or run the cookie command in the Linkgo help."
        )
    if "This video is unavailable" in reason or "Video unavailable" in reason:
        return "That video is not available on YouTube."
    if "Private video" in reason:
        return "That video is private."
    if "age-restricted" in reason or "Sign in to confirm your age" in reason:
        return "That video needs an age check. Sign in at youtube.com in Safari, then try again."
    return reason


def _ytdlp_json(args: List[str], timeout: int = 90) -> dict:
    """yt-dlp as a source of facts: one JSON document for the arguments."""
    command = _tool("yt-dlp") + [
        "--no-warnings",
        "--no-playlist",
        "--ignore-errors",
        *_ytdlp_auth_args(),
        "-J",
    ] + args
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="YouTube did not answer in time.") from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"yt-dlp could not start: {exc}") from exc
    if done.returncode != 0 or not (done.stdout or "").strip():
        reason = _ytdlp_reason(done.stderr or "", "it gave no answer")
        raise HTTPException(status_code=502, detail=f"YouTube could not be read: {reason}")
    try:
        return json.loads(done.stdout)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="yt-dlp sent something unreadable.") from exc


def _watch_shape(entry: dict) -> dict:
    """One row of a search or a suggestion list."""
    return {
        "id": str(entry.get("id") or ""),
        "title": entry.get("title") or "",
        "channel": entry.get("uploader") or entry.get("channel") or "",
        "duration": entry.get("duration"),
        "views": entry.get("view_count"),
    }


def _watch_streams(info: dict) -> dict:
    """The two streams this page can play: sound alone, and sound with picture."""
    formats = [f for f in (info.get("formats") or []) if f.get("url")]
    sound = [
        f
        for f in formats
        if f.get("vcodec") in (None, "none") and f.get("acodec") not in (None, "none")
    ]
    sound.sort(
        key=lambda f: (f.get("ext") == "m4a", f.get("abr") or f.get("tbr") or 0),
        reverse=True,
    )
    # A file that already carries both tracks needs no merging, so it plays the
    # moment it is asked for — and 720p is the top of what YouTube serves that way.
    picture = [
        f
        for f in formats
        if f.get("vcodec") not in (None, "none")
        and f.get("acodec") not in (None, "none")
        and f.get("ext") == "mp4"
        and (f.get("height") or 0) <= 720
    ]
    picture.sort(key=lambda f: f.get("height") or 0, reverse=True)
    return {
        "audio": bool(sound),
        # A live stream has no end, so it cannot be merged into a file, and no
        # download of it would finish either.
        "video": not info.get("is_live"),
        "height": picture[0].get("height") if picture else None,
        "_urls": {
            "audio": sound[0]["url"] if sound else None,
            "video": picture[0]["url"] if picture else None,
        },
    }


WATCH_INFO_LOCKS: dict = {}
WATCH_INFO_GUARD = threading.Lock()


def _watch_info(vid: str, fresh: bool = False) -> dict:
    """Facts and stream addresses for one video, kept for a few hours.

    The first play asks for the same video twice at once — the player starts the
    bytes and the page asks for the title — so both share one run of yt-dlp.
    """
    now = time.time()
    kept = WATCH_CACHE.get(vid)
    if kept and not fresh and now - kept["at"] < WATCH_CACHE_TTL:
        return kept["data"]

    with WATCH_INFO_GUARD:
        lock = WATCH_INFO_LOCKS.setdefault(vid, threading.Lock())
    with lock:
        now = time.time()
        kept = WATCH_CACHE.get(vid)
        if kept and not fresh and now - kept["at"] < WATCH_CACHE_TTL:
            return kept["data"]
        return _watch_resolve(vid, now)


def _watch_resolve(vid: str, now: float) -> dict:
    """One run of yt-dlp, and a few hours of use out of the answer."""
    info = _ytdlp_json([f"https://www.youtube.com/watch?v={vid}"])
    streams = _watch_streams(info)
    urls = streams.pop("_urls")
    data = {
        "id": vid,
        "title": info.get("title") or "YouTube",
        "channel": info.get("uploader") or info.get("channel") or "",
        "channel_url": info.get("uploader_url") or info.get("channel_url") or "",
        "followers": info.get("channel_follower_count"),
        "duration": info.get("duration"),
        "views": info.get("view_count"),
        "date": info.get("upload_date") or "",
        "description": (info.get("description") or "").strip()[:1200],
        "related": [],
        "live": bool(info.get("is_live")),
        "urls": urls,
        **streams,
    }
    WATCH_CACHE[vid] = {"at": now, "data": data}
    return data


def _watch_text(block) -> str:
    """The words of a YouTube text block, whichever shape it arrives in."""
    if not isinstance(block, dict):
        return ""
    if block.get("simpleText"):
        return str(block["simpleText"])
    return "".join(
        str(run.get("text") or "")
        for run in (block.get("runs") or [])
        if isinstance(run, dict)
    )


def _watch_nodes(node):
    """Every dictionary under this branch of the page's data."""
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _watch_nodes(value)
    elif isinstance(node, list):
        for value in node:
            yield from _watch_nodes(value)


def _watch_seconds(text: str):
    parts = [part for part in (text or "").split(":") if part.strip().isdigit()]
    if not parts:
        return None
    total = 0
    for part in parts:
        total = total * 60 + int(part)
    return total


def _watch_suggestions(vid: str, title: str, channel: str) -> List[dict]:
    """What YouTube offers under "Up next"; nearby videos when that is empty."""
    found: List[dict] = []
    seen = {vid}
    try:
        request = urllib.request.Request(
            f"https://www.youtube.com/watch?v={vid}&hl=en",
            headers={"User-Agent": WATCH_UA, "Accept-Language": "en-US,en;q=0.9"},
        )
        with urllib.request.urlopen(request, timeout=20) as response:
            page = response.read(3_000_000).decode("utf-8", "replace")
        at = page.find("ytInitialData = ")
        if at >= 0:
            start = page.find("{", at)
            data = json.JSONDecoder().raw_decode(page[start:])[0]
            for node in _watch_nodes(data):
                renderer = node.get("compactVideoRenderer")
                if not isinstance(renderer, dict):
                    continue
                other = str(renderer.get("videoId") or "")
                if not other or other in seen:
                    continue
                seen.add(other)
                found.append(
                    {
                        "id": other,
                        "title": _watch_text(renderer.get("title")),
                        "channel": _watch_text(renderer.get("longBylineText"))
                        or _watch_text(renderer.get("shortBylineText")),
                        "duration": _watch_seconds(_watch_text(renderer.get("lengthText"))),
                        "views": None,
                    }
                )
    except (OSError, ValueError, http.client.HTTPException):
        found = []

    if len(found) < 4:
        query = " ".join(part for part in (channel, title) if part).strip()
        if query:
            try:
                nearby = _ytdlp_json([f"ytsearch12:{query}", "--flat-playlist"], timeout=60)
                for entry in nearby.get("entries") or []:
                    other = str(entry.get("id") or "")
                    if other and other not in seen:
                        seen.add(other)
                        found.append(_watch_shape(entry))
            except HTTPException:
                pass
    return found[:12]


@app.get("/api/watch/search")
def watch_search(q: str = "", limit: int = 18) -> dict:
    """Videos that answer a search — the same search the downloads use."""
    text = (q or "").strip()
    if not text:
        return {"items": []}
    count = max(1, min(int(limit or 18), 30))
    info = _ytdlp_json([f"ytsearch{count}:{text}", "--flat-playlist"], timeout=60)
    return {
        "items": [
            _watch_shape(entry) for entry in (info.get("entries") or []) if entry.get("id")
        ]
    }


@app.get("/api/watch/item")
def watch_item(id: str) -> dict:
    """Everything the watch page shows about one video."""
    vid = watch_id(id)
    data = dict(_watch_info(vid))
    data["urls"] = {}  # signed addresses stay on this side of the wire
    data["related"] = _watch_suggestions(vid, data.get("title") or "", data.get("channel") or "")
    return data


WATCH_DIR = Path("/tmp/linkgo-watch")
WATCH_DISK_LIMIT = 1500 * 1024 * 1024
# A small note beside the pictures, so the panel can name them after a restart.
WATCH_INDEX = WATCH_DIR / "index.json"
WATCH_INDEX_GUARD = threading.Lock()
WATCH_TEMP_RE = re.compile(r"^[A-Za-z0-9_-]{11}-(?:480|720)\.mp4$")


def _watch_titles() -> dict:
    """The saved names of the prepared pictures; an empty map when none."""
    try:
        data = json.loads(WATCH_INDEX.read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _watch_titles_write(titles: dict) -> None:
    try:
        WATCH_DIR.mkdir(parents=True, exist_ok=True)
        spare = WATCH_INDEX.with_suffix(".tmp")
        spare.write_text(json.dumps(titles), "utf-8")
        spare.replace(WATCH_INDEX)
    except OSError:
        pass


def _watch_title_save(stem: str, title: str) -> None:
    with WATCH_INDEX_GUARD:
        titles = _watch_titles()
        titles[stem] = str(title or "")[:300]
        _watch_titles_write(titles)


def _watch_oembed_title(vid: str) -> str:
    """The name YouTube gives a public video, without yt-dlp or a download."""
    target = urllib.parse.quote(f"https://www.youtube.com/watch?v={vid}", safe="")
    request = urllib.request.Request(
        f"https://www.youtube.com/oembed?format=json&url={target}",
        headers={"User-Agent": WATCH_UA},
    )
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            data = json.loads(response.read(200_000).decode("utf-8", "replace"))
    except (OSError, ValueError, http.client.HTTPException):
        return ""
    return str(data.get("title") or "")[:300]


def _watch_sweep() -> None:
    """Keep the merged pictures from filling the disk: the old ones go first."""
    try:
        files = sorted(
            WATCH_DIR.glob("*.mp4"), key=lambda item: item.stat().st_mtime, reverse=True
        )
    except OSError:
        return
    total = 0
    now = time.time()
    # A merge that was killed leaves half a file behind, and the sweeper above
    # only looks at finished pictures. Old halves go on time alone, so a merge
    # that is still writing keeps its own part.
    try:
        for part in WATCH_DIR.glob("*.part"):
            if now - part.stat().st_mtime > 6 * 60 * 60:
                part.unlink(missing_ok=True)
    except OSError:
        pass
    for marker in WATCH_DIR.glob("*.mp4.h264"):
        if not marker.with_name(marker.name[:-5]).exists():
            marker.unlink(missing_ok=True)
    for index, item in enumerate(files):
        try:
            size = item.stat().st_size
            if (
                index > 11
                or now - item.stat().st_mtime > 6 * 60 * 60
                or total + size > WATCH_DISK_LIMIT
            ):
                item.unlink(missing_ok=True)
                continue
            total += size
        except OSError:
            continue
    # Forget the names of the pictures that are gone.
    try:
        alive = {path.stem for path in WATCH_DIR.glob("*.mp4")}
    except OSError:
        alive = set()
    with WATCH_INDEX_GUARD:
        titles = _watch_titles()
        kept = {stem: title for stem, title in titles.items() if stem in alive}
        if kept != titles:
            _watch_titles_write(kept)


WATCH_LOCKS: dict = {}
WATCH_LOCKS_GUARD = threading.Lock()


def _watch_codec_ok(target: Path) -> bool:
    """True when the picture is H.264, which Safari on every device can play."""
    probe = _ffprobe_exe()
    if probe is None:
        return False
    try:
        done = subprocess.run(
            [str(probe), "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=codec_name", "-of", "csv=p=0", str(target)],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return (done.stdout or "").strip().lower() == "h264"


def _watch_ready(target: Path) -> bool:
    """yt-dlp renames its output only when the merge is finished, so a file is whole."""
    try:
        stat = target.stat()
    except OSError:
        return False
    if stat.st_size <= 0 or time.time() - stat.st_mtime >= WATCH_CACHE_TTL:
        return False
    marker = target.with_name(target.name + ".h264")
    if marker.exists():
        return True
    # Pictures made before this release may be AV1 or VP9; those must be remade.
    if not _watch_codec_ok(target):
        return False
    try:
        marker.touch()
    except OSError:
        pass
    return True


def _watch_lock(target: Path) -> threading.Lock:
    """One merge at a time per file: two plays must not write the same path."""
    with WATCH_LOCKS_GUARD:
        return WATCH_LOCKS.setdefault(str(target), threading.Lock())


WATCH_LONG_MIX = 30 * 60
# A long mix can start from YouTube's own small pieces in Safari. The joined file
# stays for Chrome, for short videos, and for every failure.
WATCH_HLS_MAX_HEIGHT = 480
WATCH_HLS_TTL = 30 * 60
WATCH_HLS_CACHE: dict = {}
WATCH_HLS_LOCKS: dict = {}
WATCH_HLS_GUARD = threading.Lock()
# Short local names for the signed YouTube addresses. The phone only ever sees
# /api/watch/hls?u=<12 characters>, so a long list stays small.
WATCH_HLS_URLS: dict = {}
WATCH_HLS_KEYS: dict = {}
WATCH_HLS_URL_TTL = 6 * 60 * 60
WATCH_HLS_URL_LIMIT = 30000


class _WatchHlsLogFilter(logging.Filter):
    """A piece is fetched every few seconds; keep those lines out of the log."""

    def filter(self, record):
        try:
            return "/api/watch/hls" not in record.getMessage()
        except Exception:
            return True


logging.getLogger("uvicorn.access").addFilter(_WatchHlsLogFilter())


def _watch_height(duration) -> int:
    """The picture size Linkgo picks by itself: sharp for a normal video, small
    for a long mix, where the tall file is twice the download before it starts."""
    try:
        seconds = float(duration or 0)
    except (TypeError, ValueError):
        seconds = 0
    return 480 if seconds > WATCH_LONG_MIX else 720


def _watch_file(vid: str, height: str = "auto") -> Path:
    """A picture with its sound, merged here so it can be sought while it plays."""
    asked = str(height or "auto").strip().lower()
    info = None
    if asked not in ("480", "720"):
        info = _watch_info(vid)
        asked = str(_watch_height(info.get("duration")))
    tall = int(asked)
    target = WATCH_DIR / f"{vid}-{tall}.mp4"
    if _watch_ready(target):
        return target

    # A live stream has no end to merge to. Refuse it before yt-dlp starts, so a
    # tap on one never sets the Mac downloading for quarter of an hour.
    if info is None:
        info = _watch_info(vid)
    if info.get("live") or not info.get("video"):
        raise HTTPException(status_code=409, detail="That video has no picture to play.")

    WATCH_DIR.mkdir(parents=True, exist_ok=True)
    with _watch_lock(target):
        if _watch_ready(target):  # another request finished it while this one waited
            return target
        _watch_sweep()
        done = _watch_merge(vid, tall, target)
        _watch_title_save(target.stem, str(info.get("title") or ""))
        return done


def _watch_merge(vid: str, tall: int, target: Path) -> Path:
    # Safari plays H.264 on every iPhone and Mac; AV1 and VP9 do not always play.
    command = _tool("yt-dlp") + [
        f"https://www.youtube.com/watch?v={vid}",
        # A picture Safari can decode, with the sound that goes with it.
        "-f",
        f"bv*[height<={tall}][vcodec^=avc1]+ba[acodec^=mp4a]/"
        f"bv*[height<={tall}][vcodec^=avc1]+ba/"
        f"bv*[vcodec^=avc1]+ba[acodec^=mp4a]/"
        f"bv*[vcodec^=avc1]+ba",
        "--merge-output-format",
        "mp4",
        "--no-playlist",
        "--no-warnings",
        "-o",
        str(target),
    ] + _ytdlp_auth_args() + _ytdlp_ffmpeg_args()
    # An older picture may use a format this browser cannot play; make it again.
    target.unlink(missing_ok=True)
    target.with_name(target.name + ".h264").unlink(missing_ok=True)
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=900)
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(
            status_code=504, detail="The picture took too long to prepare."
        ) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"yt-dlp could not start: {exc}") from exc
    if not target.exists():
        reason = _ytdlp_reason(done.stderr or "", "yt-dlp gave no answer")
        raise HTTPException(status_code=502, detail=f"The picture could not be prepared: {reason}")
    target.with_name(target.name + ".h264").touch()
    return target


@app.get("/api/watch/file")
def watch_file(id: str, request: Request, height: str = "auto") -> Response:
    """The picture with its sound, as a file the player can seek in."""
    return _file_response(_watch_file(watch_id(id), height), request)


def _watch_hls_url(vid: str) -> str:
    """The HLS master address YouTube gave this video, or "".

    yt-dlp's JSON keeps only the separate picture and sound addresses, so the
    player answer is read from a page dump. That costs about 1.3 seconds and is
    cached; the signed address lives for six hours.
    """
    now = time.time()
    with WATCH_HLS_GUARD:
        kept = WATCH_HLS_CACHE.get(vid)
        if kept and now - kept[1] < kept[2]:
            return kept[0]
        lock = WATCH_HLS_LOCKS.setdefault(vid, threading.Lock())
    with lock:
        now = time.time()
        with WATCH_HLS_GUARD:
            kept = WATCH_HLS_CACHE.get(vid)
            if kept and now - kept[1] < kept[2]:
                return kept[0]
        url = ""
        try:
            with tempfile.TemporaryDirectory(prefix="linkgo-hls-") as folder:
                command = _tool("yt-dlp") + [
                    f"https://www.youtube.com/watch?v={vid}",
                    "--no-playlist",
                    "--no-warnings",
                    "--write-pages",
                    "-F",
                ] + _ytdlp_auth_args()
                subprocess.run(command, cwd=folder, capture_output=True, text=True, timeout=30)
                for page in Path(folder).glob("*youtubei_v1_player*.dump"):
                    text = page.read_text("utf-8", errors="replace")
                    match = re.search(r'"hlsManifestUrl":"([^"]+)"', text)
                    if match:
                        url = match.group(1).replace("\\u0026", "&").replace("\\/", "/")
                        break
        except (OSError, subprocess.TimeoutExpired):
            url = ""
        with WATCH_HLS_GUARD:
            WATCH_HLS_CACHE[vid] = (url, now, WATCH_HLS_TTL if url else 300)
            if len(WATCH_HLS_CACHE) > 40:
                for key in sorted(WATCH_HLS_CACHE, key=lambda key: WATCH_HLS_CACHE[key][1])[:20]:
                    WATCH_HLS_CACHE.pop(key, None)
        return url


def _watch_hls_get(address: str) -> tuple:
    """One list or one piece from YouTube, read by this Mac."""
    request = urllib.request.Request(
        address,
        headers={
            "User-Agent": WATCH_UA,
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        return response.read(6 * 1024 * 1024), response.headers.get("Content-Type") or ""


def _watch_hls_verify(token: str) -> str:
    """The address behind a short link, or "" when it is not ours."""
    now = time.time()
    with WATCH_HLS_GUARD:
        kept = WATCH_HLS_URLS.get(token or "")
        if not kept:
            return ""
        if kept[1] <= now:
            WATCH_HLS_URLS.pop(token, None)
            WATCH_HLS_KEYS.pop(kept[0], None)
            return ""
        return kept[0]


def _watch_hls_local(address: str, base: str) -> str:
    """A YouTube address made local, so the phone only talks to this server."""
    absolute = urllib.parse.urljoin(base, address)
    parsed = urllib.parse.urlparse(absolute)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not (
        host == "googlevideo.com" or host.endswith(".googlevideo.com")
    ):
        return absolute
    now = time.time()
    with WATCH_HLS_GUARD:
        key = WATCH_HLS_KEYS.get(absolute)
        if key:
            kept = WATCH_HLS_URLS.get(key)
            if kept and kept[1] > now:
                return f"/api/watch/hls?u={key}"
            WATCH_HLS_URLS.pop(key, None)
            WATCH_HLS_KEYS.pop(absolute, None)
        key = secrets.token_urlsafe(9)
        WATCH_HLS_URLS[key] = (absolute, now + WATCH_HLS_URL_TTL)
        WATCH_HLS_KEYS[absolute] = key
        if len(WATCH_HLS_URLS) > WATCH_HLS_URL_LIMIT:
            for old in sorted(WATCH_HLS_URLS, key=lambda name: WATCH_HLS_URLS[name][1])[:5000]:
                stored, _ = WATCH_HLS_URLS.pop(old)
                WATCH_HLS_KEYS.pop(stored, None)
    return f"/api/watch/hls?u={key}"


def _watch_hls_media(text: str, base: str) -> str:
    """Point a small-piece list at this server."""
    lines = []
    for line in text.splitlines():
        if line.startswith(("#EXT-X-MAP:", "#EXT-X-KEY:")):
            line = re.sub(
                r'URI="([^"]+)"',
                lambda match: f'URI="{_watch_hls_local(match.group(1), base)}"',
                line,
            )
            lines.append(line)
        elif line.startswith("#"):
            lines.append(line)
        elif line.strip():
            lines.append(_watch_hls_local(line.strip(), base))
        else:
            lines.append(line)
    return "\n".join(lines) + "\n"


def _watch_hls_master(text: str, base: str) -> str:
    """Point the top list at this server, drop subtitles, and cap the picture."""
    lines = []
    skip_url = False
    for line in text.splitlines():
        if line.startswith("#EXT-X-MEDIA:"):
            if "TYPE=SUBTITLES" in line:
                continue
            lines.append(
                re.sub(
                    r'URI="([^"]+)"',
                    lambda match: f'URI="{_watch_hls_local(match.group(1), base)}"',
                    line,
                )
            )
        elif line.startswith("#EXT-X-STREAM-INF:"):
            match = re.search(r"RESOLUTION=\d+x(\d+)", line)
            height = int(match.group(1)) if match else 0
            if height > WATCH_HLS_MAX_HEIGHT:
                skip_url = True
                continue
            line = re.sub(r'SUBTITLES="[^"]*",?', "", line).replace(",,", ",").rstrip(",")
            lines.append(line)
            skip_url = False
        elif line.strip() and not line.startswith("#"):
            if skip_url:
                skip_url = False
                continue
            lines.append(_watch_hls_local(line.strip(), base))
        else:
            lines.append(line)
    return "\n".join(lines) + "\n"


@app.get("/api/watch/live")
def watch_live(id: str):
    """A long mix as small pieces for Safari; every other case is the file."""
    vid = watch_id(id)
    info = _watch_info(vid)
    if info.get("live") or not info.get("video"):
        raise HTTPException(status_code=409, detail="That video has no picture to play.")
    try:
        seconds = float(info.get("duration") or 0)
    except (TypeError, ValueError):
        seconds = 0
    if seconds <= WATCH_LONG_MIX:
        return RedirectResponse(url=f"/api/watch/file?id={vid}", status_code=307)
    address = _watch_hls_url(vid)
    if not address:
        return RedirectResponse(url=f"/api/watch/file?id={vid}", status_code=307)
    try:
        data, _ = _watch_hls_get(address)
        master = _watch_hls_master(data.decode("utf-8", "replace"), address)
    except (OSError, ValueError, http.client.HTTPException):
        master = ""
    if "#EXT-X-STREAM-INF" not in master:
        return RedirectResponse(url=f"/api/watch/file?id={vid}", status_code=307)
    return Response(
        master,
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/watch/hls")
def watch_hls(u: str):
    """One list or one piece of the fast stream, fetched by this Mac."""
    address = _watch_hls_verify(u)
    if not address:
        raise HTTPException(status_code=400, detail="That fast-stream link is not valid.")
    try:
        data, kind = _watch_hls_get(address)
    except (OSError, ValueError, http.client.HTTPException) as exc:
        raise HTTPException(status_code=502, detail="The fast stream stopped.") from exc
    if "mpegurl" in (kind or "").lower() or urllib.parse.urlparse(address).path.endswith(".m3u8"):
        playlist = _watch_hls_media(data.decode("utf-8", "replace"), address)
        return Response(
            playlist,
            media_type="application/vnd.apple.mpegurl",
            headers={"Cache-Control": "no-store"},
        )
    path = urllib.parse.urlparse(address).path
    if path.endswith(".ts") and (not kind or "octet-stream" in kind.lower()):
        kind = "video/mp2t"
    return Response(
        data,
        media_type=kind or "application/octet-stream",
        headers={"Cache-Control": "private, max-age=600"},
    )


class WatchTempDelete(BaseModel):
    names: List[str] = []


@app.get("/api/watch/temp")
def watch_temp() -> dict:
    """The temporary pictures on the disk, newest first."""
    _watch_sweep()
    titles = _watch_titles()
    found = []
    try:
        for path in WATCH_DIR.glob("*.mp4"):
            try:
                found.append((path.stat().st_mtime, path))
            except OSError:
                continue
    except OSError:
        found = []
    found.sort(key=lambda pair: pair[0], reverse=True)
    items = []
    for _, path in found:
        if not WATCH_TEMP_RE.match(path.name):
            continue
        vid, tall = path.stem.rsplit("-", 1)
        try:
            stat = path.stat()
        except OSError:
            continue
        title = str(titles.get(path.stem) or "")
        if not title:
            kept = WATCH_CACHE.get(vid) or {}
            title = str((kept.get("data") or {}).get("title") or "")
        items.append(
            {
                "name": path.name,
                "id": vid,
                "height": int(tall),
                "size": stat.st_size,
                "at": int(stat.st_mtime),
                "title": title,
            }
        )
    # Pictures made before this list existed have no saved name. YouTube's own
    # oEmbed answers with one, so the list reads like a list of videos.
    missing = []
    for item in items:
        if not item["title"] and item["id"] not in missing:
            missing.append(item["id"])
    guessed: dict = {}
    if missing:
        with ThreadPoolExecutor(max_workers=min(8, len(missing))) as pool:
            for vid, title in zip(missing, pool.map(_watch_oembed_title, missing)):
                if title:
                    guessed[vid] = title
        for item in items:
            if not item["title"]:
                item["title"] = guessed.get(item["id"], "")
    with WATCH_INDEX_GUARD:
        current = _watch_titles()
        changed = False
        for item in items:
            key = Path(item["name"]).stem
            if item["title"] and current.get(key) != item["title"]:
                current[key] = item["title"]
                changed = True
        if changed:
            _watch_titles_write(current)
    return {"items": items, "total": sum(item["size"] for item in items)}


@app.post("/api/watch/temp/delete")
def watch_temp_delete(payload: WatchTempDelete) -> dict:
    """Delete the named temporary pictures. None of them is a kept file."""
    removed: List[str] = []
    with WATCH_INDEX_GUARD:
        titles = _watch_titles()
        for name in payload.names:
            base = Path(str(name)).name
            if base != name or not WATCH_TEMP_RE.match(base):
                continue
            try:
                (WATCH_DIR / base).unlink()
            except (OSError, ValueError):
                continue
            removed.append(base)
            titles.pop(Path(base).stem, None)
        if removed:
            _watch_titles_write(titles)
    return {"removed": removed}


@app.get("/api/watch/stream")
def watch_stream(request: Request, id: str, kind: str = "audio") -> Response:
    """Relay the sound, or the picture with its sound, from YouTube to the page."""
    vid = watch_id(id)
    wanted = "audio" if kind == "audio" else "video"
    asked_range = request.headers.get("range")
    last_error = "That video has no stream Linkgo can play."

    for attempt in (0, 1):
        data = _watch_info(vid, fresh=attempt == 1)
        source = data.get("urls", {}).get(wanted) or data.get("urls", {}).get("video")
        if not source:
            raise HTTPException(status_code=502, detail=last_error)

        headers = {"User-Agent": WATCH_UA, "Accept": "*/*"}
        if asked_range:
            headers["Range"] = asked_range
        outgoing = urllib.request.Request(source, headers=headers)
        try:
            upstream = urllib.request.urlopen(outgoing, timeout=30)
        except urllib.error.HTTPError as exc:
            exc.close()
            last_error = f"YouTube answered HTTP {exc.code}."
            if exc.code in (403, 404, 410) and attempt == 0:
                continue  # the signed address went stale; ask for a fresh one
            return Response(status_code=exc.code, content=last_error + "\n", media_type="text/plain")
        except (OSError, ValueError) as exc:
            last_error = f"The stream could not be reached: {exc}"
            if attempt == 0:
                continue
            return Response(status_code=502, content=last_error + "\n", media_type="text/plain")

        head = upstream.read(4096)
        passthrough = {"Cache-Control": "no-store"}
        for name in ("Content-Range", "Accept-Ranges", "Content-Length", "Last-Modified", "ETag"):
            value = upstream.headers.get(name)
            if value:
                passthrough[name] = value

        def pipe(handle=upstream, first=head):
            try:
                yield first
                for block in iter(lambda: handle.read(RELAY_CHUNK), b""):
                    yield block
            finally:
                handle.close()

        return StreamingResponse(
            pipe(),
            status_code=getattr(upstream, "status", 200) or 200,
            headers=passthrough,
            media_type=upstream.headers.get_content_type(),
        )

    return Response(status_code=502, content=last_error + "\n", media_type="text/plain")


app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")


@app.middleware("http")
async def no_store_assets(request: Request, call_next):
    """Local files: always revalidate, so a forgotten version bump cannot strand an
    old script in a browser."""
    response = await call_next(request)
    if request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store"
    return response


# Locked lists are remembered in the background: the relay refuses their
# channels from the first click, without holding up the app's start.
threading.Thread(target=_load_locked_streams, daemon=True, name="linkgo-locks").start()


if __name__ == "__main__":
    MUSIC_ROOT.mkdir(parents=True, exist_ok=True)
    uvicorn.run(app, host="127.0.0.1", port=8791, log_level="info")
