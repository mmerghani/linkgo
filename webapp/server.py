"""Linkgo — a small local web front-end for spotDL and yt-dlp.

Routes a pasted link to the right downloader:
  * open.spotify.com/...  -> spotDL (tags, cover art, lyrics)
  * anything else         -> yt-dlp  (YouTube, TikTok, Instagram, SoundCloud, ...)

Downloads land directly in ~/Music as Title.ext; rows can be renamed in place.
Binds to 127.0.0.1 only: this is a personal tool for one machine.
"""

from __future__ import annotations

import mimetypes
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:  # mutagen is a spotDL dependency, but never let the app die without it
    from mutagen import File as MutagenFile
    from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1
    from mutagen.mp4 import MP4
except Exception:  # pragma: no cover
    MutagenFile = None
    ID3 = TIT2 = MP4 = APIC = TALB = TPE1 = None

HERE = Path(__file__).resolve().parent
MUSIC_ROOT = Path.home() / "Music"
IMPORT_ROOT = Path.home() / "Downloads"
AUDIO_EXT = {".mp3", ".m4a", ".flac", ".ogg", ".opus", ".wav", ".aac", ".aiff"}
VIDEO_EXT = {".mp4", ".webm", ".mkv", ".mov", ".m4v"}
MEDIA_EXT = AUDIO_EXT | VIDEO_EXT
SCAN_LIMIT = 5000

SPOTIFY_RE = re.compile(r"open\.spotify\.com/(?:intl-[a-z-]+/)?(track|album|playlist|artist)/", re.I)
PCT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)%")
RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
BAD_NAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
SUNO_RE = re.compile(r"suno\.com/(?:s/|song/)", re.I)
SUNO_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
app = FastAPI(title="Linkgo", docs_url=None, redoc_url=None)


# --------------------------------------------------------------------------- #
# library
# --------------------------------------------------------------------------- #

_cache: Dict[str, dict] = {}
_cache_lock = threading.Lock()
_scan_lock = threading.Lock()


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
    info = {"title": None, "artist": None, "album": None, "duration": None, "cover": False}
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
    info["cover"] = _has_cover(media)
    return info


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


def _write_title(path: Path, title: str) -> Optional[str]:
    """Write the title tag. Returns None on success, a message when it fails."""
    if MutagenFile is None:
        return "Tag writing is unavailable in this environment."
    try:
        media = MutagenFile(path)
    except Exception as exc:
        return f"Could not read that file's tags: {exc}"
    if media is None:
        return "That file type has no editable tags."

    suffix = path.suffix.lower()
    try:
        tags = getattr(media, "tags", None)
        if ID3 is not None and isinstance(tags, ID3):
            tags.setall("TIT2", [TIT2(encoding=3, text=[title])])
        elif MP4 is not None and isinstance(media, MP4):
            media["\xa9nam"] = [title]
        elif tags is not None and suffix in {".flac", ".ogg", ".opus"}:
            media["title"] = title
        elif ID3 is not None and suffix in {".mp3", ".wav", ".aiff"}:
            media.add_tags()
            media.tags.setall("TIT2", [TIT2(encoding=3, text=[title])])
        else:
            return None  # mkv/webm and friends: the file rename still happens
        media.save()
    except Exception as exc:
        return f"Could not save the title: {exc}"
    return None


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


def scan_library() -> List[dict]:
    items: List[dict] = []
    if not MUSIC_ROOT.exists():
        return items

    with _scan_lock:
        seen = 0
        for path in MUSIC_ROOT.rglob("*"):
            if seen >= SCAN_LIMIT:
                break
            if path.suffix.lower() not in MEDIA_EXT:
                continue
            try:
                if not path.is_file():
                    continue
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

            parent = path.parent
            tags = _read_tags(path)
            record = {
                "path": str(path.relative_to(MUSIC_ROOT)),
                "name": path.name,
                "title": tags["title"] or path.stem,
                "artist": tags["artist"] or (parent.name if parent != MUSIC_ROOT else ""),
                "album": tags["album"] or "",
                "duration": tags["duration"],
                "size": stat.st_size,
                "mtime": stat.st_mtime,
                "kind": "video" if path.suffix.lower() in VIDEO_EXT else "audio",
                "cover": tags["cover"],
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


def detect_kind(url: str) -> str:
    if SPOTIFY_RE.search(url):
        return "spotify"
    if SUNO_RE.search(url):
        return "suno"
    return "ytdlp"


def build_command(job: Job) -> List[str]:
    if job.kind == "spotify":
        return _tool("spotdl") + [
            job.url,
            "--simple-tui",
            "--print-errors",
            "--output",
            str(MUSIC_ROOT / "{title}.{output-ext}"),
        ]

    command = _tool("yt-dlp") + [
        job.url,
        "--newline",
        "--no-mtime",
        "--embed-metadata",
        "--embed-thumbnail",
        "-o",
        str(MUSIC_ROOT / "%(title)s.%(ext)s"),
    ]
    if job.mode == "audio":
        return command + ["-x", "--audio-format", "mp3", "--audio-quality", "0"]
    return command + ["-f", "bv*+ba/b", "--merge-output-format", "mp4"]


# --------------------------------------------------------------------------- #
# suno  (share pages leak a public cloudfront clip; yt-dlp has no extractor)   #
# --------------------------------------------------------------------------- #


class SunoError(Exception):
    """A Suno share link that could not be turned into a file."""


def _fetch(url: str, referer: Optional[str] = None, timeout: float = 45) -> bytes:
    headers = {"User-Agent": SUNO_UA}
    if referer:
        headers["Referer"] = referer
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def _suno_details(url: str) -> dict:
    """Read a Suno song out of its share page: title, artist, audio, cover."""
    request = urllib.request.Request(url, headers={"User-Agent": SUNO_UA})
    with urllib.request.urlopen(request, timeout=45) as response:
        page = response.read().decode("utf-8", "replace")
        final = response.geturl()

    text = page.replace('\\"', '"')
    title = re.search(r'<meta property="og:title" content="([^"]*)"', page)
    image = re.search(r'<meta property="og:image" content="([^"]*)"', page)
    creator = re.search(r'"display_name":"([^"]*)","handle":"([^"]*)"', text)
    media = re.search(r'"url":"(https://[^"]+\.(?:m4a|mp3))"', text)
    song = re.search(r"/song/([0-9a-f-]{36})", final)

    if not title or not title.group(1).strip():
        raise SunoError("That Suno page had no song on it. Is the link still public?")

    if song:
        song_id = song.group(1)
        audio = media.group(1) if media else f"https://cdn1.suno.ai/{song_id}.mp3"
        small_cover = f"https://cdn2.suno.ai/image_{song_id}.jpeg"
    else:
        audio = media.group(1) if media else None
        small_cover = None

    if not audio:
        raise SunoError("Could not find an audio file on that Suno page.")

    artist = "Suno"
    if creator:
        artist = creator.group(1).strip() or creator.group(2).strip() or "Suno"

    return {
        "title": title.group(1).strip(),
        "artist": artist,
        "audio": audio,
        "cover": image.group(1) if image else small_cover,
        "cover_small": small_cover,
    }


def _download(
    url: str,
    destination: Path,
    job: "Job",
    low: float,
    high: float,
    referer: Optional[str] = None,
) -> None:
    headers = {"User-Agent": SUNO_UA}
    if referer:
        headers["Referer"] = referer
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=60) as response, destination.open("wb") as handle:
        total = int(response.headers.get("content-length") or 0)
        written = 0
        while True:
            if job.status == "cancelled":
                raise SunoError("Cancelled")
            chunk = response.read(1 << 16)
            if not chunk:
                break
            handle.write(chunk)
            written += len(chunk)
            if total:
                job.progress = max(job.progress, low + (high - low) * min(1.0, written / total))


def _suno_cover(*urls: Optional[str]) -> Optional[bytes]:
    for url in [candidate for candidate in urls if candidate]:
        try:
            blob = _fetch(url, referer="https://suno.com/")
        except Exception:
            continue
        if blob[:2] == b"\xff\xd8" or blob[:4] == b"\x89PNG":
            return blob
    return None


def _tag_suno(path: Path, title: str, artist: str, cover: Optional[bytes]) -> Optional[str]:
    if ID3 is None or TIT2 is None:
        return None
    try:
        tags = ID3()
        tags.add(TIT2(encoding=3, text=[title]))
        if TPE1 is not None:
            tags.add(TPE1(encoding=3, text=[artist]))
        if TALB is not None:
            tags.add(TALB(encoding=3, text=["Suno"]))
        if cover and APIC is not None:
            mime = "image/png" if cover[:4] == b"\x89PNG" else "image/jpeg"
            tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=cover))
        tags.save(path)
    except Exception as exc:
        return f"Saved without tags: {exc}"
    return None


def _safe_stem(text: str, limit: int = 120) -> str:
    stem = BAD_NAME_RE.sub("", text or "").strip(" .")
    return (stem or "Suno song")[:limit].strip(" .") or "Suno song"


def _suno_download(job: Job) -> None:
    details = _suno_details(job.url)
    job.line = f"{details['title']} — {details['artist']}"
    job.log.append(f"Found {details['title']} by {details['artist']}")

    stem = _safe_stem(details["title"])
    destination = MUSIC_ROOT / f"{stem}.mp3"
    counter = 2
    while destination.exists():
        destination = MUSIC_ROOT / f"{stem} ({counter}).mp3"
        counter += 1

    with tempfile.TemporaryDirectory(prefix="crate-suno-") as work:
        source = Path(work) / "source"
        job.line = "Downloading from Suno"
        _download(details["audio"], source, job, 0.0, 78.0, referer="https://suno.com/")
        if source.stat().st_size == 0:
            raise SunoError("Suno sent an empty file for that song.")

        head = source.read_bytes()[:16]
        if b"ftyp" not in head[:12] and head[:4] not in {b"OggS", b"\x1aE\xdf\xa3"}:
            raise SunoError(
                "Suno serves share links an encrypted clip, and a free plan has 0 downloads, so "
                "Suno's server never hands out the real file — no link or saved session can fetch "
                "it. Record the tab from the Record a Tab panel, or buy a download pack / Pro and "
                "use ⋯ → Download → MP3, then Import from Downloads here."
            )

        job.line = "Converting to mp3"
        converted = Path(work) / "converted.mp3"
        ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        result = subprocess.run(
            [
                ffmpeg, "-y", "-v", "error", "-i", str(source),
                "-vn", "-c:a", "libmp3lame", "-q:a", "0", str(converted),
            ],
            capture_output=True,
            text=True,
            errors="replace",
        )
        job.progress = 90.0
        if result.returncode != 0 or not converted.exists():
            tail = (result.stderr or "").strip().splitlines()
            raise SunoError(tail[-1] if tail else "ffmpeg could not convert that Suno file.")

        note = _tag_suno(
            converted,
            details["title"],
            details["artist"],
            _suno_cover(details.get("cover"), details.get("cover_small")),
        )
        if note:
            job.log.append(note)
        job.progress = 96.0

        shutil.move(str(converted), str(destination))

    job.log.append(f"Saved {destination.name}")


def run_suno_job(job: Job) -> None:
    job.status = "running"
    job.started = time.time()
    before = {row["path"] for row in scan_library()}
    try:
        _suno_download(job)
        job.progress = 100.0
        job.status = "done"
        job.line = "Saved" if job.mode == "audio" else "Saved as audio — Suno has no video here"
    except SunoError as exc:
        if job.status != "cancelled":
            job.status = "error"
            job.error = str(exc)
            job.line = str(exc)[:180]
    except Exception as exc:
        job.status = "error"
        job.error = f"Suno download failed: {exc}"
        job.line = job.error[:180]
    job.finished = time.time()
    after = scan_library()
    job.outputs = [row["path"] for row in after if row["path"] not in before]
    if job.status == "done" and not job.outputs:
        job.line = "Already in your library"


def run_job(job: Job) -> None:
    if job.status == "cancelled":  # cancelled while it was still queued
        return
    if job.kind == "suno":
        run_suno_job(job)
        return
    job.status = "running"
    job.started = time.time()
    before = {row["path"] for row in scan_library()}
    command = build_command(job)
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
        job.status = "error"
        job.error = f"Could not start the downloader: {exc}"
        job.finished = time.time()
        return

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

    code = job.proc.wait()
    job.finished = time.time()
    if job.status == "cancelled":  # terminate() lands here as a non-zero exit
        job.line = "Cancelled"
        return
    after = scan_library()
    job.outputs = [row["path"] for row in after if row["path"] not in before]

    if code == 0:
        job.status = "done"
        job.progress = 100.0
        job.line = "Saved" if job.outputs else "Already in your library"
    else:
        job.status = "error"
        job.error = job.log[-1] if job.log else f"The downloader exited with code {code}."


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


@app.get("/")
def index() -> FileResponse:
    return FileResponse(HERE / "static" / "index.html")


@app.get("/api/state")
def state() -> dict:
    return {
        "music_root": str(MUSIC_ROOT),
        "exists": MUSIC_ROOT.exists(),
        "count": len(scan_library()),
        "spotdl": Path(sys.executable).with_name("spotdl").exists() or shutil.which("spotdl") is not None,
        "ytdlp": Path(sys.executable).with_name("yt-dlp").exists() or shutil.which("yt-dlp") is not None,
    }


@app.get("/api/library")
def library() -> dict:
    return {"items": scan_library()}


@app.post("/api/record")
async def record_tab(request: Request) -> dict:
    """Save audio captured from a browser tab as a tagged mp3."""
    title = (request.query_params.get("title") or "").strip()
    artist = (request.query_params.get("artist") or "").strip()
    body = await request.body()
    if len(body) < 4096:
        raise HTTPException(status_code=400, detail="That recording was empty.")
    if len(body) > 300 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="That recording is too long.")

    title = title or f"Recording {time.strftime('%Y-%m-%d %H.%M')}"
    artist = artist or "Suno"

    stem = _safe_stem(title)
    destination = MUSIC_ROOT / f"{stem}.mp3"
    counter = 2
    while destination.exists():
        destination = MUSIC_ROOT / f"{stem} ({counter}).mp3"
        counter += 1

    with tempfile.TemporaryDirectory(prefix="crate-record-") as work:
        source = Path(work) / "take.webm"
        source.write_bytes(body)
        converted = Path(work) / "take.mp3"
        ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        result = subprocess.run(
            [
                ffmpeg, "-y", "-v", "error", "-i", str(source),
                "-vn", "-c:a", "libmp3lame", "-q:a", "0", str(converted),
            ],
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
        _tag_suno(converted, title, artist, None)
        shutil.move(str(converted), str(destination))

    return {
        "ok": True,
        "path": str(destination.relative_to(MUSIC_ROOT.resolve())),
        "name": destination.name,
        "title": title,
        "artist": artist,
    }


@app.get("/api/downloads")
def downloads() -> dict:
    """Media sitting in ~/Downloads that is not in the library yet."""
    if not IMPORT_ROOT.exists():
        raise HTTPException(status_code=404, detail="There is no Downloads folder on this Mac.")
    known = {(Path(row["path"]).name, row["size"]) for row in scan_library()}
    found: List[dict] = []
    try:
        entries = list(IMPORT_ROOT.iterdir())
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
    return {"files": found[:30], "total": len(found)}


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
    mode = "video" if payload.mode == "video" else "audio"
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
            job = Job(id=uuid.uuid4().hex[:12], url=url, mode=mode, kind=detect_kind(url))
            JOBS[job.id] = job
            WORK_QUEUE.put(job)
            created.append(job.public())
    return {"jobs": created}


@app.get("/api/jobs")
def list_jobs() -> dict:
    with JOBS_LOCK:
        jobs = sorted(JOBS.values(), key=lambda job: job.created)
    return {"jobs": [job.public() for job in jobs]}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That download is already gone.")
    if job.status == "running" and (job.proc is not None or job.kind == "suno"):
        if job.proc is not None:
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
    target = safe_path(payload.path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="That file is not in the music folder any more.")

    title = " ".join(payload.title.split())
    if not title:
        raise HTTPException(status_code=400, detail="Give the track a title.")
    if len(title) > 200:
        raise HTTPException(status_code=400, detail="That title is too long.")

    destination = target.with_name(_clean_file_name(payload.filename or target.name, target))
    if destination != target and destination.exists():
        raise HTTPException(
            status_code=409,
            detail=f"There is already a file called {destination.name}.",
        )

    retitled = _read_tags(target)["title"] != title
    if retitled:
        problem = _write_title(target, title)
        if problem:
            raise HTTPException(status_code=400, detail=problem)

    if destination != target:
        try:
            target.rename(destination)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"Could not rename the file: {exc}")
        with _cache_lock:
            _cache.pop(str(target), None)

    return {
        "ok": True,
        "path": str(destination.relative_to(MUSIC_ROOT.resolve())),
        "name": destination.name,
        "title": title,
        "retitled": retitled,
        "renamed": destination != target,
    }


@app.get("/api/stream")
def stream(path: str, request: Request):
    target = safe_path(path)
    if target == MUSIC_ROOT:
        raise HTTPException(status_code=400, detail="Pick a file to play.")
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


@app.get("/api/cover")
def cover(path: str) -> Response:
    target = safe_path(path)
    found = _cover_bytes(target)
    if not found:
        raise HTTPException(status_code=404, detail="No cover art in that file.")
    data, media_type = found
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=600"},
    )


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


@app.post("/api/shutdown")
def shutdown() -> dict:
    """Stop this local server — what the Quit Linkgo button calls."""

    def stop() -> None:
        time.sleep(0.4)  # let the response reach the browser first
        os._exit(0)

    threading.Thread(target=stop, daemon=True).start()
    return {"ok": True}


app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")


if __name__ == "__main__":
    MUSIC_ROOT.mkdir(parents=True, exist_ok=True)
    uvicorn.run(app, host="127.0.0.1", port=8791, log_level="info")
