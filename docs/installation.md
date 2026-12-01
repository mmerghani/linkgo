# Linkgo setup

Linkgo is a local web app that turns pasted links into files in `~/Music`. This page covers
everything needed to get it running on your machine.

## Requirements

- **macOS** — the `Linkgo.app` launcher is a macOS applet (the server itself is plain Python and
  can be started by hand on other platforms).
- **Python 3.11 – 3.15** — Linkgo's own code and the spotDL package it is built on.
- **[uv](https://docs.astral.sh/uv/)** — creates and manages the project environment.
- **[FFmpeg](https://ffmpeg.org/)** — required by spotDL and used for audio conversions. Install it
  system-wide with `brew install ffmpeg`, or let spotDL fetch its own copy with
  `.venv/bin/spotdl --download-ffmpeg`.
- **[Deno](https://docs.deno.com/runtime/getting_started/installation/)** — recommended by spotDL:
  some YouTube downloads need it, including videos marked "made for kids". spotDL can install it
  locally with `.venv/bin/spotdl --download-deno`.

## Install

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
`.venv/bin/python` from the folder that contains the app.

Rebuild the bundle with `sh webapp/build_app.sh` after editing `webapp/launcher.applescript`.

## Run without the app

```sh
uv run python webapp/server.py
```

Then open <http://127.0.0.1:8791>. Press `Ctrl+C` in the terminal to stop the server.

## Where files go

Downloads and saved recordings land in `~/Music`; the import action reads from `~/Downloads`. The
server only listens on the loopback address, so nothing is exposed to the network.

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
