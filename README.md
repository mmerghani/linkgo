<p align="center"><img src="webapp/icon-1024.png" width="104" height="104" alt="Linkgo app icon"></p>

# Linkgo

**Linkgo** is a small local web app for downloading music and video from links you paste.

- Spotify links (`open.spotify.com/...`) are resolved by **spotDL**, which finds the track on YouTube and writes the tags, cover art and lyrics.
- Every other link (YouTube, SoundCloud, TikTok, Instagram, …) or whatever you think of which has audio or  video .
- Downloads land in `~/Music`, where Linkgo shows them as a library you can play, rename in place and open in Finder. Existing files can be imported from `~/Downloads`, and audio captured from a browser tab can be saved as a tagged mp3.

The app runs entirely on your machine and only listens on `127.0.0.1:8791` — nothing is uploaded anywhere and there is no account.

[![Docs](https://img.shields.io/badge/docs-mmerghani.github.io%2Flinkgo-blue?style=flat-square)](https://mmerghani.github.io/linkgo/)

## Install

One line, no clone, no `uv sync` by hand:

```sh
curl -fsSL https://raw.githubusercontent.com/mmerghani/linkgo/main/install.sh | bash
```

It downloads the newest release into `~/Library/Application Support/Linkgo/app`, builds that
project's Python environment, lets spotDL fetch FFmpeg if you have none, verifies `Linkgo.app`
against the release checksum and puts it in `/Applications`, then opens it. macOS only. The first
launch asks for permission to read your Downloads folder, which the import feature needs.

## Record a Tab

This is the feature Linkgo was built around: it records what **any** browser tab is playing, for
everywhere that streams something but never offers it as a file — a radio show, a live set, an
artist's player page, a page that only plays while you are looking at it. Nothing about the recorder
is site-specific: if a tab can play it, Linkgo can capture it.

Open the song or clip in its own browser tab, switch to the **Record a Tab** tab beside Paste a Link, pick **Start Recording**, choose
that tab in the share dialog and tick **Also share tab audio**. Press **Stop and Save** when it ends
and the take lands in `~/Music`, ready to play. **Audio** (the default) saves a tagged mp3; **Video**
keeps the picture and the sound and saves an mp4, using the same Title and Artist fields. Sound is
captured digitally, so headphones and speaker volume make no difference.

![The Record a Tab panel: the three steps for capturing a tab, the Title and Artist fields, the Audio and Video modes, and Start Recording beside the library](docs/images/linkgo-app-record.png)

## Library and player

Linkgo is also the player for what it downloads. Everything in `~/Music` is the library, newest
first, with cover art, artist, album and duration; a file added by hand shows up the same way, and a
video that carries no artwork shows a frame from the clip instead of a grey placeholder.

- Click a row to play it; videos open in a floating player instead of the bottom bar.
- Filter by title, artist or album as you type, and sort by when it arrived, title A–Z or Z–A,
  artist, or length — the sort applies to the filtered list and is remembered.
- Quick filter chips pull up just the files that still need fixing: unknown artist, videos only, or
  no cover of their own, each with its count. They combine with each other and with the filter box.
- Tick the box on several rows and act once: add them all to a playlist, or move them all to the
  Trash behind a single confirmation.
- The bar has shuffle, previous/next, play/pause, repeat (off / all / one), a seek slider and a live
  level meter. <kbd>Space</kbd> toggles playback and <kbd>←</kbd> / <kbd>→</kbd> jump five seconds.
- Each row's tags — title, artist, album, year, track and cover art — can be edited in place, and the
  last edit can be undone with one click. Every row can also be revealed in Finder or moved to the
  macOS Trash with its trash button, which stops playback first if that file is the one playing.
- Lyrics: the lines button in the player fetches time-synced lyrics from LRCLIB and scrolls them above
  the player, with a local cache so they still show offline. Entries that carry word-level timings
  light up word by word; the rest highlight a line at a time. A half-second nudge lines lyrics up with
  a different master, and the offset is remembered per file.
- **Play next** on a row parks that track after the one playing; the list button in the bar shows what
  is lined up. Playlists keep their own order in `~/Library/Application Support/Linkgo/playlists.json`
  and play through as a set, so next/previous and repeat follow the list, not the whole library, and
  each one saves into `~/Music` as an `.m3u8` for VLC or any player that reads playlists.
- The **Channels** tab, beside Paste a Link and Record a Tab, loads an IPTV `.m3u`/`.m3u8` link — or a
  JSON channel feed from an API — into
  a screen of its own — a rail of saved lists and groups, a grid of cards with names, groups and logos,
  and a search box — and plays the stream in the floating player with LIVE in the clock. While it is
  open the library and its masthead buttons step aside; they come back untouched on the other tabs.
  Lists can be named and saved in the rail (`channels.json`) and reopened from there. Star any channel
  to keep it in **My channels** — rename it, reorder it, remove it — and it survives reloading the list
  (`favorites.json`); a name there is only your label, never a change to the stream. Nothing is
  downloaded and nothing joins the library. **Check streams** marks the ones that no longer answer and says why
  (**no signal · host not found**; **Hide dead** removes them), and HLS plays through `hls.js`, fetched once, except in Safari. Channels
  that ask for their own `User-Agent` or `Referer` in `#EXTVLCOPT` — or that refuse the browser but
  answer the server — play through the local relay, marked **via relay** on the row. The relay only
  fetches addresses a playlist it read actually named. A feed API that needs a key takes it under
  **Feed headers** — kept in `feed_headers.json` on this Mac and sent by the server, never handed to
  the page. iptv-org's own `streams.json` API is dressed from that project's channel and logo files
  — trimmed and cached in `Application Support/Linkgo/iptv-org` — so its cards carry the logos and
  groups its playlists do.
- The **Convert** tab changes sounds, videos and pictures to other formats on this Mac — MP3, WAV,
  FLAC, M4A, OGG, OPUS, AIFF for sound; MP4, WebM, MOV, MKV, AVI, GIF for video; JPG, PNG, WebP, GIF,
  BMP, TIFF for pictures — and a video can become a sound file too. Pick or drop files, choose the
  format for each, and the result lands in `~/Music` or `~/Pictures/Linkgo`. A converting row shows
  the percent done, speed and time left, and **Cancel** stops it; quitting Linkgo stops any
  conversion still running.
- Choose which folders under `~/Music` count as the library (Music.app keeps its own copies in
  `~/Music/Music/Media.localized`), and find duplicates — identical files or the same title and length
  — to clear out with a move to the Trash.

![The Linkgo library with a song playing: rows with cover art, titles, artists and durations, the lyrics card over the list with the sung line lit, a clip floating in the top corner, and the player bar at the bottom](docs/images/linkgo-library-player.png)

## Requirements

- macOS (the `Linkgo.app` launcher is a macOS applet)
- Python 3.11+
- [uv](https://docs.astral.sh/uv/) for the Python environment
- [FFmpeg](https://ffmpeg.org/) — required by spotDL and used for conversions
- [Deno](https://docs.deno.com/runtime/getting_started/installation/) — recommended by spotDL so that YouTube downloads keep working

## Build and run with Linkgo.app

```sh
uv sync                    # create .venv and install dependencies
sh webapp/build_app.sh     # build Linkgo.app in this folder
```

Then double-click **Linkgo.app**. It starts the server in the background, waits for it to answer, and opens <http://127.0.0.1:8791> in your browser.

- Double-clicking again while it is running simply reopens the page.
- To stop everything, use **Quit Linkgo** in the page.
- Keep `Linkgo.app` inside the Linkgo folder: the launcher looks for `.venv/bin/python` next to it, then for an install made by `install.sh` in `~/Library/Application Support/Linkgo/app`.
- Releasing: `sh scripts/release.sh 0.1.0` builds `dist/Linkgo-0.1.0.zip` and `dist/SHA256SUMS`, the two files `install.sh` downloads.
- Rebuild the app with `sh webapp/build_app.sh` after changing `webapp/launcher.applescript` (the icon lives in `webapp/Linkgo.icns`).

To run the server without the app:

```sh
uv run python webapp/server.py
```

and open <http://127.0.0.1:8791>.

## Built on spotDL

Linkgo is a front-end built on [spotDL](https://github.com/spotDL/spotify-downloader), the MIT-licensed Spotify downloader. Thanks to the spotDL maintainers and their community, whose work this builds on. The spotDL source, its copyright notice and the [MIT licence](LICENSE) in this repository are retained unchanged; anything Linkgo adds is covered by the same licence.

## Personal use

Linkgo is a personal tool, made for one person's own library on their own machine. It is not a service and is not intended for public hosting or for redistributing other people's work. You are responsible for what you download and for following the terms of the services and the law where you live.
