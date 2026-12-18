# Linkgo setup

Linkgo is a local web app that turns pasted links into files in `~/Music`. This page covers
everything needed to get it running on your machine.

## Quick install (no clone)

Linkgo.app is published as a release asset, so nothing has to be cloned or built by hand:

```sh
curl -fsSL https://raw.githubusercontent.com/mmerghani/linkgo/main/install.sh | bash
```

The installer, in order:

1. downloads the newest release's source into `~/Library/Application Support/Linkgo/app`;
1. installs [uv](https://docs.astral.sh/uv/) if it is not already there, and creates that project's
   Python environment with it (the first run downloads a managed Python, so it takes a minute);
1. lets spotDL fetch its own FFmpeg when you have none installed;
1. downloads `Linkgo.app`, checks it against the release's `SHA256SUMS` and puts it in
   `/Applications` (or `~/Applications` when that is not writable);
1. opens the app, which starts the server and shows the page.

The app bundle is ad-hoc signed rather than notarised, so nothing is verified by Apple's gatekeeper;
the checksum against the release is what tells you the download is the one that was published. The
first launch asks for permission to read your Downloads folder.

To install somewhere else, or to try it without touching your setup:

```sh
LINKGO_SUPPORT_DIR=/tmp/linkgo/app LINKGO_APPS_DIR=/tmp/linkgo/apps \
  curl -fsSL https://raw.githubusercontent.com/mmerghani/linkgo/main/install.sh | bash
```

`LINKGO_VERSION=0.1.0` pins a release instead of taking the newest, and `LINKGO_SKIP_APP=1` installs
only the source and environment.

## Requirements

- **macOS** — the `Linkgo.app` launcher is a macOS applet (the server itself is plain Python and
  can be started by hand on other platforms).
- **Python 3.11 – 3.15** — Linkgo's own code and the spotDL package it is built on.
- **[uv](https://docs.astral.sh/uv/)** — creates and manages the project environment.
- **[FFmpeg](https://ffmpeg.org/)** — required by spotDL and used for audio conversions. Install it
  system-wide with `brew install ffmpeg`, or let spotDL fetch its own copy with
  `.venv/bin/spotdl --download-ffmpeg`. Linkgo checks each FFmpeg it finds and uses one that
  starts, so a broken Homebrew build on the PATH does not stop downloads.
- **[Deno](https://docs.deno.com/runtime/getting_started/installation/)** — recommended by spotDL:
  some YouTube downloads need it, including videos marked "made for kids". spotDL can install it
  locally with `.venv/bin/spotdl --download-deno`.

## From a clone

From the Linkgo folder:

```sh
uv sync
```

This creates `.venv/` with the dependencies and installs the `spotdl` command inside it. Nothing is
installed system-wide, and nothing is downloaded until you ask Linkgo to download something.

## Build and run the app

```sh
sh webapp/build_app.sh
```

The script compiles `webapp/launcher.applescript` into `Linkgo.app` in the project folder, applies
the icon from `webapp/Linkgo.icns`, and ad-hoc signs the bundle. Then **double-click Linkgo.app**:

1. It starts `webapp/server.py` in the background, detached from the app.
1. It waits until the server answers on `127.0.0.1:8791`.
1. It opens <http://127.0.0.1:8791> in your default browser.

Double-clicking again while the server is running just reopens the page. Use **Quit Linkgo** in the
page to stop it. Keep `Linkgo.app` inside the Linkgo folder — the launcher starts the server with
`.venv/bin/python` from the folder that contains the app. An install made by `install.sh` works
differently: the launcher finds its files in `~/Library/Application Support/Linkgo/app`, which is why
the app can sit in `/Applications` on its own.

Rebuild the bundle with `sh webapp/build_app.sh` after editing `webapp/launcher.applescript`.

## Run without the app

```sh
uv run python webapp/server.py
```

Then open <http://127.0.0.1:8791>. Press `Ctrl+C` in the terminal to stop the server.

## Where files go

Downloads and saved recordings land in `~/Music`; the import action reads from `~/Downloads`. The
server only listens on the loopback address, so nothing is exposed to the network.

## Recording from a tab

Plenty of places stream a track or a clip but never hand over a file: a radio show, a live set, an
artist's player page, a page that only plays while you watch it. Nothing about the recorder is
site-specific, so any tab that plays works.

1. Open the song or clip in its own browser tab and press play.
1. In Linkgo, open the **Record a Tab** tab beside Paste a Link. Pick **Audio** or **Video** — Audio is the default and saves a
   tagged mp3, Video keeps the picture and the sound and saves an mp4. Set **Title** and **Artist**
   if you want them written into the file's tags.
1. Press **Start Recording**, pick the tab in the share dialog, and tick **Also share tab audio**.
   Without that tick the take comes through silent (and a video take with no sound is refused).
1. Press **Stop and Save** when it ends. Recording runs until you stop it, or until you stop sharing
   the tab.

The take is converted and saved to `~/Music`, so it shows up in the library like any other download:
mp3 for audio, mp4 (h264 + AAC) for video, which plays in Linkgo's floating video player. Sound is
captured digitally from the tab, so headphones, speaker volume and room noise make no difference —
only what the page itself plays is recorded. Tab capture needs Chrome or another Chromium browser;
browsers without it (such as Safari) are told so when you press Start.

![The Record a Tab panel: the three steps for capturing a tab, the Title and Artist fields, the Audio and Video modes, and Start Recording beside the library](images/linkgo-app-record.png)

A DRM-protected player (the kind that needs Widevine, as subscription services use) deliberately
keeps its picture out of screen capture: Chrome hands over the sound but no frames. Linkgo refuses a
video take that arrives without a picture instead of saving a black clip, and the message says so. If
an ordinary page still records black, turn off Chrome's graphics acceleration (Settings → System) and
retry, or share the whole screen rather than the tab.

## Docker (spotDL CLI only)

The repository also ships a `Dockerfile` and `docker-compose.yml` that run the spotDL command line
in a container. This does **not** serve Linkgo's web page — it is for headless use, or for Linux
machines that cannot run `Linkgo.app`:

```sh
PUID=$(id -u) PGID=$(id -g) docker compose build
docker compose run --rm linkgo "https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b"
```

The entrypoint is spotDL's own CLI, so any spotDL operation works (`download`, `sync`, `save`, …).
Downloads land in the `linkgo_music` volume, mounted at `/music` inside the container. To copy them
out:

```sh
docker compose up --no-start linkgo
docker compose cp linkgo:/music/. ./downloads/
```

To write straight into a folder instead, replace the volume line in `docker-compose.yml` with
`- ./music:/music`.

## Built on spotDL

Linkgo is a front-end built on [spotDL](https://github.com/spotDL/spotify-downloader), the
MIT-licensed Spotify downloader. The spotDL source, its copyright notice and the
[MIT licence](https://github.com/spotDL/spotify-downloader/blob/master/LICENSE) in this repository
are retained unchanged; anything Linkgo adds is covered by the same licence.

## Personal use

Linkgo is a personal tool, made for one person's own library on their own machine. It is not a
service and is not intended for public hosting or for redistributing other people's work. You are
responsible for what you download and for following the terms of the services and the law where you
live.
