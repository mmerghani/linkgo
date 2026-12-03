# Linkgo

**Linkgo** is a small local web app for downloading music and video from links you paste.

- Spotify links (`open.spotify.com/...`) are resolved by **spotDL**, which finds the track on YouTube and writes the tags, cover art and lyrics.
- Every other link (YouTube, SoundCloud, TikTok, Instagram, …) is fetched with **yt-dlp**.
- Downloads land in `~/Music` as a library you can play, rename in place and reveal, with imports from `~/Downloads` and audio captured from a browser tab saved as tagged mp3s.

It runs entirely on your machine, only listens on `127.0.0.1:8791`, and needs no account. It can
also record the audio — or the picture — of any browser tab — [**Record a Tab**](installation.md#recording-audio-from-a-tab)
— for sites that stream a song but will not give you the file.

![The Linkgo page: the header actions on the left, the Paste a Link and Record a Tab tabs, the Audio and Video modes, and the player bar at the bottom](images/linkgo-app.png)

## Setup

See **[Linkgo setup](installation.md)** for requirements, installing with `uv`, building and running `Linkgo.app`, running the server by hand, and where files end up.

These pages are published at <https://mmerghani.github.io/linkgo/>, so the setup guide can be shared with someone who only has the link.

## Built on spotDL

Linkgo is a front-end built on [spotDL](https://github.com/spotDL/spotify-downloader), the MIT-licensed Spotify downloader. Its source, copyright notice and the [MIT licence](https://github.com/spotDL/spotify-downloader/blob/master/LICENSE) are retained unchanged; anything Linkgo adds is covered by the same licence.

## Personal use

Linkgo is a personal tool for one person's own library on their own machine — not a service, and not intended for public hosting or redistribution. What that means in practice is spelled out in [Linkgo setup](installation.md#personal-use).
