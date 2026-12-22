# Using Linkgo

Everything below happens in the page Linkgo.app opens at <http://127.0.0.1:8791>. Setup is on the
[Linkgo setup](installation.md) page; this one is about the everyday flows.

## Pasting links

Paste one link per line into the field at the top and press **Download** (or just <kbd>Enter</kbd>
— <kbd>Shift</kbd> + <kbd>Enter</kbd> adds another line).

- Spotify links go to spotDL, which also writes tags, cover art and lyrics.
- Everything else — YouTube, SoundCloud, TikTok, Instagram, … — goes to yt-dlp.
- A TikTok photo post (a slideshow, `tiktok.com/@someone/photo/…`) in **Audio** or **Video** mode
  is downloaded as its sound: the post's music track as a tagged `.mp3`. Choose **Images** to save
  the pictures themselves.
- A short share link — `tiktok.com/t/…`, `vm.tiktok.com/…`, `vt.tiktok.com/…` — is followed to the
  post it opens first, so one that points at a photo post downloads the same way. An expired code
  goes nowhere, and the link is then passed on as it was.
- Only `http://` and `https://` links are accepted, and a link already in the batch is ignored.
- Some pages play audio but never serve a file. Linkgo does not scrape those pages: the job stops
  with a note pointing at **Record a Tab**, which captures what the tab is already playing.
- If a download stops with "FFmpeg is missing or broken on this Mac", run `brew reinstall ffmpeg`
  (or `brew upgrade ffmpeg-full`) in Terminal, then try the link again. Linkgo skips a broken
  Homebrew FFmpeg and uses a working copy when one is installed.
- Each link becomes a row in the queue with a progress line. A running download can be cancelled,
  and a finished or failed row can be cleared with **Forget**.

## Audio, Video or Images

The pills under the field choose what a batch produces:

| Mode       | Result                                                                 |
| ---------- | ---------------------------------------------------------------------- |
| **Audio**  | A tagged `.mp3` with cover art, ready for the library and any player   |
| **Video**  | An `.mp4` with its sound, played in Linkgo's video surface             |
| **Images** | Every picture in the post, in order, in `~/Pictures/Linkgo`            |

The choice applies to every link in that batch; switch modes and paste again for a mixed set.

**Images** is for the platforms whose posts are photos rather than a file: Instagram carousels,
TikTok slideshows, and anything else with a picture post. A post that mixes pictures and clips saves
both, numbered `01`, `02`, … in the order they were posted; the slideshow's own music is not copied.
Everything lands in that one folder, and the **Images** tab lists it newest first: click a thumbnail
to see the picture full size, use the arrows or <kbd>←</kbd>/<kbd>→</kbd> to step through the rest,
and <kbd>Esc</kbd> closes it. **Move to Trash** in the viewer asks once and then moves the picture to
the macOS Trash, where it can still be put back; the grid updates straight away. The **Images** tab
label carries the number of saved pictures and refreshes when a download finishes, so a new batch is
visible from any tab. A finished image job also gets a **Show** button beside **Dismiss** that opens
the folder in Finder.

Instagram answers a signed-out request with `401` for every post, so Linkgo asks the browser you are
already signed in to Instagram with (Chrome, Brave, Edge, Firefox, then Safari) for its cookies and
tries again — it never asks for a password, and macOS may ask once whether Linkgo may read that
browser. TikTok slideshows need no session. If every attempt fails, the row says so and points at
signing in to that site in a browser first.

## Convert a file

The **Convert** tab turns a sound, video or picture into another format with the FFmpeg that Linkgo
already uses. Nothing is sent to an outside service.

Press **Choose Files** (or drop files on the box) — you can add several at once, and sounds, videos
and pictures can share the same list. Each file shows a **to** menu with the formats it can become:

| File | Formats |
| ---- | ------- |
| Sound (mp3, wav, flac, m4a, ogg, opus, aac, aiff, …) | MP3, WAV, FLAC, M4A, OGG, OPUS, AIFF |
| Video (mp4, mov, mkv, webm, avi, …) | MP4, WebM, MOV, MKV, AVI, GIF; or any sound format to keep only the sound |
| Picture (jpg, png, webp, gif, heic, bmp, tiff, …) | JPG, PNG, WebP, GIF, BMP, TIFF |

Pick the format for each file and press **Convert**. The file name stays the same with the new
extension — `weam.mp3` becomes `weam.wav` — and if that name is already taken, Linkgo adds ` (2)`.
Converted sounds and videos go to `~/Music`; converted pictures, and any GIF made from a video, go
to `~/Pictures/Linkgo`. Everything above joins the library or the Images tab straight away except
AVI, BMP and TIFF — those stay out of Linkgo's lists, so open them with another app. **Show in
Finder** beside a finished file opens it where it was saved.

While a file converts, its row shows a progress bar with the percent done, the speed (for example
`3.9×`) and the time left. A picture, or a file whose length FFmpeg cannot read, shows a moving bar
instead. Press **Cancel** on the row to stop that file: FFmpeg stops at once and no partial file is
kept. When the list has more files, the next one starts by itself, and the line under the list sums
up the batch. A cancelled file counts as waiting, so **Convert** starts it again. If you quit Linkgo
while a file converts, Linkgo stops FFmpeg and deletes its temporary files.

A GIF made from a video is an animation, at 12 frames a second and no wider than 640 pixels; a
picture made from an animated GIF keeps the first frame only. The Convert tab uses the same FFmpeg
as the downloader, so if no working copy is found, the row says how to repair it.

## The library

The library is simply what is in `~/Music`, newest first. Anything you add there by hand shows up
too, and anything Linkgo downloads appears without a refresh.

- The **filter** box searches titles, artists, albums and file names as you type.
- The **Sort** menu orders the list: recently added (the default), title A–Z or Z–A, artist, or
  longest/shortest first. It applies to whatever the filter is showing, and the last choice is
  remembered the next time you open Linkgo.
- Three quick filters sit under the heading — **Unknown artist**, **Videos only** and **No cover** —
  each showing how many files it would bring up. They stack with each other and with the filter box,
  the current sort still applies, and clicking a chip again turns it off. They are the fastest way to
  see just the files whose tags or artwork still need work.
- Click a row to play it. Audio plays from the bar at the bottom; videos open a small player in the
  top corner, over the page, so nothing shifts around when it appears. Drag the dotted grip above a
  clip to put it anywhere, and double-click the grip to send it back to the corner. The button at the
  top-left of the clip pops it into your system's picture-in-picture window; the panel gets out of
  the way while it plays there, and comes back when that little window is closed.
- A video with no artwork of its own shows a frame from the clip as its cover (taken about a tenth
  of the way in, so title cards and fades are skipped). Those frames are cached in
  `~/Library/Application Support/Linkgo/covers` and never change the file.
- The bar at the bottom has shuffle, previous/next, play/pause, repeat (off / all / one) and a seek
  slider. <kbd>Space</kbd> toggles playback and <kbd>←</kbd> / <kbd>→</kbd> jump five seconds,
  as long as you are not typing in a field.
- Each row has a folder button that reveals the file in Finder, and a trash button that moves the file
  to the macOS Trash after a confirmation. Nothing is deleted outright; empty the Trash when you mean it,
  and if the file was playing the player stops first.
- To act on several files at once, tick the box at the start of their rows. A compact bar appears
  above the list — only while something is ticked, and only as wide as its buttons — with **Add to
  playlist**, **Move to Trash** and **Clear**: one playlist or one confirmation for the whole lot. The
  selection survives sorting and filtering, and files that leave the library drop out of it on their
  own.

![The Linkgo library with a song playing: rows with cover art, titles, artists and durations, the lyrics card over the list with the sung line lit, a clip floating in the top corner, and the player bar at the bottom](images/linkgo-library-player.png)

## Library folders

Linkgo scans `~/Music` and everything under it, which on a Mac usually includes the copies Music.app
keeps in `~/Music/Music/Media.localized` — the same songs, listed twice. **Folders** in the header
lists every folder that holds audio or video, with how many files it contributes. Untick one to leave
it, and everything inside it, out of the library; each folder shows its whole subtree, so unticking
`Music` hides every copy inside it at once, and the folders underneath grey out because they follow.

The choice is saved in `~/Library/Application Support/Linkgo/settings.json` and deletes nothing —
tick the box again to bring the files back.

## Duplicates

**Duplicates** groups library files that are the same audio: first those with identical bytes, then
those with the same title and length, which catches a re-encode or an mp3 sitting next to its mp4.
Tick the copies you do not want and press **Move N files to Trash**: they go to the macOS Trash, where
Finder would have put them, so nothing is lost until you empty it. The groups refresh after each
clean-up.

## Playlists and what plays next

Two ways to line up what you hear next, neither of which touches the files themselves.

**Play next.** The arrow button on a row parks that track after the one playing, and the list button
in the player bar shows what is lined up. Each queued track is a row like the library's — thumbnail,
title, artist, length — and clicking it plays it right away; a trash icon fades in on hover to drop it
from the queue, and **Clear queue** empties the lot. The queue survives a reload, is consumed one
track at a time as each song ends, and an empty queue leaves normal playback (and shuffle/repeat)
alone.

**Playlists.** The **Playlists** button in the header keeps named lists in
`~/Library/Application Support/Linkgo/playlists.json`. Each playlist shows the cover art of its first
track, its name and how many tracks (and minutes) it holds; click it to unfold the tracks, which are
laid out like library rows — art, title, artist, length — and click any of them to play the list from
that point.

The actions sit quietly on the row: play, download and trash buttons appear over a playlist when you
hover it (or tab to it), the same for removing a single track. **Download** writes the list into
`~/Music` as `<name>.m3u8` — the same plain playlist file spotDL's `--m3u` writes — so VLC, IINA or
any player that reads `.m3u` can play the list without Linkgo; it holds the files' paths, not copies.
**Delete** removes the list itself and leaves every file in the library.

The **+** button on a library row drops a small menu right under the row — it does not cover the
library — listing your playlists with how many tracks each holds. Pick one to add the track, or type a
name in the menu's field to create a list with that track already in it. Starting a playlist makes that
list the play order, so next, previous and repeat walk the playlist rather than the whole library —
click any library row to go back to the library order.

Playlists store file paths, not copies. Renaming or deleting a file therefore leaves an entry pointing
at the old path; it is skipped when the playlist plays, and shows as "not in the library" in the list.

## Watching YouTube without downloading

The **Watch** tab searches YouTube and plays what you find, so you can check a video before you keep
it — or just listen, without filling the Music folder.

The tab is its own room: when you move to Paste a Link, Record a Tab, Channels or Images, the sound
stops and the player and Up next go away with the tab. They are back when you return to Watch.
Nothing from YouTube is left beside your library, in sight or in sound.

The tab also remembers what you did last. When you open Linkgo again, the **Watch** tab comes
back with your last search in the box and the same results under it, so it opens on your search
instead of an empty page. The first time you use it there is nothing to bring back, and the tab
starts empty. If you watched a video from a pasted link instead, the last video waits there as one
row, ready to play again.

Search by name, or paste a video link straight into the box. Each result shows its picture, channel,
time and view count. Press one and it plays on the page, with the title, channel, views and date
under it and YouTube's own suggestions down the side under **Up next**. When a video ends it starts
the first suggestion by itself, the way it does on YouTube — **Autoplay**, beside the Video switch,
turns that off, and the choice stays on this device. To move on before the end, press a video under
**Up next**.

**One player, not two.** The picture uses the browser's own player: play, pause, seek, volume and
the time all sit in the bar at the bottom of the picture. Linkgo does not draw a second row under
it. To move on, press a video under **Up next**, or let **Autoplay** start the first one when the
video ends.

**The channel.** The video's own row shows the channel: a circle with its first letter, the name —
which opens the channel on youtube.com — and how many people follow it.

**Video or Audio only.** The switch under the video picks which. *Video* shows the picture and stops
when the phone locks or you leave the page. *Audio only* is the one to choose for listening with the
screen off: it keeps playing, and the lock screen shows the video with play, pause and skip.

**What happens behind the scenes.** Nothing is saved to your library. `yt-dlp` asks YouTube for the
sound, and Linkgo passes it through to the page — that part is instant. The picture is different:
YouTube no longer serves a ready-made video file, only separate sound and picture tracks, so Linkgo
merges them on the Mac into a temporary file the first time you press play. That is the few seconds
of *Preparing the picture* — and it is why the picture can be scrubbed, paused and put in picture in
picture once it starts. The file lives in `/tmp/linkgo-watch`; nothing older than six hours is kept,
and the cleanup happens the next time you play a picture or open the temporary files list. None of
it is in your library or in your playlists.

**Fast start for long mixes.** A mix longer than 30 minutes starts in Safari from YouTube's small
pieces, in two or three seconds. It makes no temporary file and uses the same 480p picture as the
joined long-mix file. If that fast stream cannot start, Linkgo prepares the joined file as before.
YouTube can change the fast link, so the joined file stays as the safe way. Chrome always uses the
joined file, and videos under 30 minutes are unchanged.

**If YouTube asks you to sign in.** YouTube can ask Linkgo to prove it is not a robot. Linkgo uses
the YouTube sign-in from Safari. Sign in at youtube.com in Safari, then play the video again. The
cookies stay on this Mac in `~/Library/Application Support/Linkgo/cookies.txt`; nothing is shared.
If YouTube asks again later, sign in at youtube.com in Safari, remove that file, and restart Linkgo so
it copies the new sign-in. If Linkgo cannot read Safari's cookies, give Linkgo **Full Disk Access**
in System Settings › Privacy & Security, or run this command in Terminal once:

```sh
"$HOME/Library/Application Support/Linkgo/app/.venv/bin/yt-dlp" \
  --cookies-from-browser safari \
  --cookies "$HOME/Library/Application Support/Linkgo/cookies.txt" \
  -F "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
```

**A picture Safari can play.** The saved picture is H.264 now. Some older saved pictures used a
newer format that Safari on the iPhone and the Mac cannot play. Linkgo makes those again in H.264
the next time you play them; that first play can take a few seconds longer. Older pictures that are
already H.264 stay as they are.

**Seeing and clearing the temporary files.** **Temporary files**, just under the search box, shows
what waits in `/tmp/linkgo-watch`: the picture, title, size and age of each file, and how much room
the folder takes. **Delete** removes one file; **Delete all** empties the folder. Linkgo also clears
the folder by itself — nothing older than six hours stays, and only the newest twelve are kept — so
this is only for when you want it gone now. A deleted file is made again the next time you play that
video.

**Keeping one.** The **Download** button under the player sends the video to the same job queue as
Paste a Link, in a format the Mac and the iPhone can play, with its cover and tags. It disappears for anything that cannot be
played here, so a live stream gets no button. After you press it the line under the search box says
so, and the file arrives in your Music folder like any other download.

**Sharing one.** The row of round buttons under the title works the way YouTube's does. **Share**
opens the share sheet on a phone, so the video goes to Messages, Mail or anywhere else, and copies
the link on a computer where there is no sheet. **Copy link** puts the ordinary `youtu.be` link on the
clipboard. **YouTube**, with the red YouTube mark, opens the same video on youtube.com in a new tab,
for the comments and the like button.

**The picture size is picked for you.** There is nothing to choose: Linkgo prepares the sharp
720p picture for a normal video, and the quicker 480p one for a mix longer than half an hour,
where the tall file would take much longer to fetch. The first play still takes a few seconds
while the Mac merges the picture with its sound; after that the file waits on the Mac for six
hours, so the same video starts at once. Use **Download** when you want the best copy YouTube
offers.

**Limits worth knowing.** The Mac must be awake and on the network, because it is the one fetching
and passing the stream. Live streams, videos that need a signed-in account, and films with copy
protection will not play. And this is the part of Linkgo that YouTube's terms do not allow; the downloader sits
in the same place, so treat the tab as a private convenience and keep `yt-dlp` up to date if a video
suddenly refuses to play.

## Channels (IPTV lists)

**Channels** — the third tab, beside **Paste a Link** and **Record a Tab** — takes a link to an `.m3u`
or `.m3u8` playlist — or to a JSON feed of the same channels — and lays it out as a screen of its own: a rail of
saved lists and groups down the left, a grid of channel cards on the right. Each card carries the
channel's name from `#EXTINF`, its groups from `group-title` (or `#EXTGRP`) and its logo from
`tvg-logo`, and relative stream addresses are resolved against the playlist's own URL. Click a card
and it plays in the floating player, with **LIVE** in the clock and seeking switched off because a live
stream has nothing to seek to. A `group-title` of `Movies;Series` counts as both groups, so the group
rail lists real groups with how many channels each holds, and the search box matches names and groups
alike — 400 matches are drawn at a time, so narrow the search to reach the rest.

A list does not have to be an `.m3u`. Many services publish their channels from an API instead, and the
same box takes such an address: the answer is walked for objects that name a stream address, and each
one becomes a card with the name, groups, logo and per-stream headers it carries. Field names differ
from feed to feed — `stream_url`, `streamUrl`, `url`, `link`, `hls`, `m3u8` for the address; `name`,
`title`, `channel_name` for the label; `logo`, `image`, `icon` for the picture; `group`, `category`,
`group-title` for the rail — so there is nothing to configure. A feed that puts a `referer` or a
`user_agent` beside a stream keeps it, and plays through the relay exactly as an `#EXTVLCOPT` channel
does. Nested feeds work too: an object holding a list of streams gives its own name to the streams
under it, and a bare array of `.m3u8` addresses is read as a list of channels. What a feed gives is
what you get — Linkgo reads it when you load or save it, and not again until you load it.

### iptv-org's API

`https://iptv-org.github.io/api/streams.json` is an index of stream addresses rather than a
catalogue: a record names the channel id, the feed, the address and its quality, and carries no logo
and no category at all. Pasted as it is, its cards are plain. Linkgo knows that feed and dresses it
from the two files iptv-org's own playlists are built from — `channels.json` for the categories and
`logos.json` for the pictures — joining on the channel id and feed, so it renders like the
`countries/*.m3u` and `categories/*.m3u` lists do.

Those two files are about 12 MB together, so only what a card needs is kept: ids to categories, and
`id|feed` to the best logo, in `~/Library/Application Support/Linkgo/iptv-org/` (a couple of
megabytes). They are fetched again when a week old, and asked once an hour after a failure. The first
load of the feed is slower while that happens; afterwards it is a lookup. The join runs only for
`iptv-org.github.io` addresses that carry channel ids — every other JSON feed, and every `.m3u`, is
left exactly as it was — and a row that brings its own logo or group keeps it. A channel the metadata
does not know, including the 2,271 rows in `streams.json` with no channel id at all, keeps a plain
card.

The playlists remain the simpler route: they are this same join, already done upstream.

Next to the search box, **All lists** searches every list you have saved at the same time, not only
the one that is loaded. The lists are read once, when you switch it on, and kept in memory for a
quarter of an hour, so typing a query then scans what was read instead of downloading seven playlists
again; the list you have open is searched in the page and appears first, and each result says which
list it came from. Choosing a group or **Favourites** in the rail goes back to the loaded list, and so
does switching **All lists** off.

The screen works from the keyboard as well as the mouse: with nothing playing, the arrow keys move
between cards — left and right along the row, up and down to the same column — and Enter plays the
focused channel. While a channel is playing, left and right change channel in the order the grid
shows, wrapping at the end, and the arrows no longer seek — there is nothing to seek in a live
stream. The previous and next buttons beside **Play** do the same, and read **Previous channel** and
**Next channel** while a stream is on.

The tab is a room of its own, not a corner of the library: while **Channels** is open the library, the
panels that belong to it and the buttons that act on it — **Import from Downloads**, **Folders**,
**Duplicates**, **Playlists**, **Show Folder** — are out of the page, and **Quit Linkgo** stays. They
come back exactly as they were, with their filters, selection and scroll where you left them, on the
other two tabs; nothing about the library changes or is rebuilt.

**My channels** is where your own picks live. The star on any card keeps that channel; choose
**Favourites** in the rail to see them, and the tab shows My channels in place of the grid, with your
channels and nothing else — the grid is not repeated beside them, and while an **All lists** search is
running My channels steps aside so the results are never shown twice; both come back exactly as they
were when the search ends. They are kept by the stream's
address, not by the list, so loading another list — or loading the same one again after it has changed
upstream — leaves them exactly where they were. **Edit** turns the row into your
list: each channel gets a name field, arrows to move it up or down, and a **×** to remove it. A name
you type is a label and nothing else: the address, the headers the stream needs and the list it came
from are never touched, so a renamed channel plays, checks and relays exactly like the original, and
changing your mind about the name costs nothing. If Linkgo is open in more than one window, a window
that comes back to the front re-reads your channels — so a star or a rename made in another window is
there when you return — and it reads only your channels: the playlist, the group filter and the last
check are left exactly as they were. While a name field is open the refresh waits, so typing is never
taken away. Favourites live in
`~/Library/Application Support/Linkgo/favorites.json`; reading them also lets their addresses through
the relay, so a favourite still plays after a restart without loading its list first.

Lists can be kept: give one a name and press **Save list**, and it appears under **Saved lists** in the
rail from then on. Click one to load that list again, or the **×** on the row to forget the entry (the
list itself belongs to whoever publishes it, so nothing is lost). Saved lists live in
`~/Library/Application Support/Linkgo/channels.json`, and the tab reopens on the list you used last.

Nothing is downloaded and nothing joins the library: a stream stays a stream, so it has no cover art,
no tags and no place in playlists or the queue. HLS plays through `hls.js`, which the page fetches
from a CDN the first time a stream needs it — those lists therefore need a connection to that CDN as
well — except in Safari, whose own player is used instead.

Many streams only answer a request that looks the way their provider expects. Lists say so in
`#EXTVLCOPT` lines — `http-user-agent` and `http-referrer` — and Xtream lists in an `#EXTHTTP` object;
Linkgo reads those and keeps them with the channel. A browser cannot send them, so such a channel
plays through the local server instead: **via relay** under the channel's name means Linkgo fetched the
stream and handed it to the player from its own address. The relay also takes over for any channel the page is
not allowed to fetch but the server is — the ones that answer `curl` with a clean 200 and the browser
with a 403. Child playlists, segments, init sections and AES keys all come back through it too, so a
stream never has to be reachable from the page itself. Only `User-Agent`, `Referer` and `Origin` are
forwarded, other headers a list asks for are ignored, and every address is still fetched by this Mac
on the connection you already have.

The relay fetches only addresses a playlist actually named: the channels of a list you loaded, the
channels of a list you saved (an all-lists search admits the rows it finds), and whatever a playlist it
served points at — child playlists, segments, init sections and keys. The page
cannot hand it an address of its own choosing, so a script that found its way into the page could not
use it to reach this Mac's own services or a device on your network. The list itself is trusted for
what it lists, of course: a stream address is fetched because the playlist said so.

Channels die, so **Check streams** asks every stream in the current view for its first bytes: from
this Mac, so it sees the same network, DNS and region limits you do, and with the headers the
channel's own list asked for. For HLS the page asks as well, because `hls.js` has to fetch the
playlist itself; when the page is refused but the server is not, the relay is asked before the
channel is judged — a 403 to the browser that the server can play is a working channel, not a dead
one. Channels that answer nowhere get a struck-through name and **no signal**, followed by what the check
saw — `host not found`, `timed out`, `refused`, `HTTP 403`, `a web page` — because a list that has gone
stale upstream and one this network cannot reach are different problems with different answers. The
line under the list's name counts the dead ones by reason too. A stream that fails the transient ways
timed out, refused or cut off is asked once more before the card is called dead: a list is checked 25 at
a time and a host can be full for a moment. **Hide dead** takes the dead cards out of the grid.

The check runs 25 streams at a time with progress shown; a 286-channel list takes a few seconds. A
check is a moment in time: streams come back and drop out, so **Check again** when a channel that used
to work fails.

A line a list leaves as a placeholder instead of an address — `[NO PUBLIC STREAM]`, as Free-TV's lists
write it — is skipped, not resolved against the playlist's own folder and offered as a channel that
can only fail.

Whole-catalogue lists are fine: a playlist file may be up to 64 MB, and a list with more than 100,000
channels is cut at that point rather than refused — the line above the picker says when a list was cut,
so a short count never looks complete when it is not. A saved chip's count is corrected the next time
you load that list, because the stream list itself changes upstream.

When an address does not work the tab says which kind of failure it was, because the fix differs: an
**HTTP 404** means the list has moved or been taken down, **that playlist is empty** means the file is
there but holds no channels, **returned a web page** means the address is not a playlist at all,
**that feed lists no channels** means a JSON answer named no stream address in it, and
an **unverified certificate** means the server does not send the certificate chain it needs — Linkgo
stops there rather than skip the check.

### Feeds that need a key

Some APIs answer only a request that carries a key. Put the feed's address in the box, press **Feed
headers** under the saved lists, write one header per line as `Name: value` — `Authorization: Bearer
…`, `X-Api-Key: …`, whatever the service documents — and press **Save**. The feed is read again at
once, and that address is asked with those headers from then on; **Remove** deletes them again.

The headers are kept by Linkgo in `~/Library/Application Support/Linkgo/feed_headers.json`, readable
only by your account (mode 600), and they are sent from this Mac. They never reach the page: the card
can tell you which names are set, never their values, so changing a key means pasting it again rather
than reading the old one back. An entry is keyed by the feed's address; a bare host
the value (`"api.example.com"`) covers every address on it, which is handy when one key is shared by
several endpoints.

They apply to the feed's own request, not to the streams inside it. A stream plays from its own
address and keeps the `#EXTVLCOPT` or `referer`/`user_agent` headers its list gives it. When a feed
answers **HTTP 401** or **HTTP 403** and nothing is saved for it, the message says so and points at
this card.

A key saved for an address is sent to that address each time you load it, and nowhere else: Linkgo
does not test what the key can do, and does not follow it to another host after a redirect.

### Locking a list

A saved list can be put behind a four-digit PIN: hover its chip in the rail and press the padlock. If
no PIN is set yet, that first lock is where one is chosen; after that a padlock locks at once, and the
digits are asked only to open something again. A locked list is
not drawn in the rail — a line stands where it was, saying what is hidden, `2 lists locked` — it is
not read when you load it, it is not read for **All lists** search, so its channels cannot turn up in
a result, and none of its streams are served, including a favourite kept from before the lock.

A channel kept in **My channels** from a locked list is left out of that row while the list is locked
— the note counts it, `23 kept · 1 locked` — and put back when the list is unlocked. Clicking a card
that came from a locked list is refused before anything starts, which matters because a stream that
answers this browser directly never passes through Linkgo's relay at all: the page asks first.

### Locking one channel

A single channel can be locked on its own, without locking the list it came from, and it does not
matter which list showed it to you: hover any card — in the loaded list's grid, in an **All lists**
result, or in **My channels** — and press the padlock beside the star. It locks on that click, like a list: only the very first lock,
when no PIN exists yet, asks you to choose one.

The lock follows the address, not the screen you found it on. A locked channel leaves **every** list it
appears in: its card is gone from the grid, **All lists** search cannot return it, a copy kept in **My
channels** leaves that row too (the note counts it, `25 kept · 1 locked`), and its stream is refused.
The lists themselves stay open and their other channels play as usual.

The rail's line says what is hidden rather than a bare count — `2 lists locked`, `3 channels locked`,
or `2 lists · 3 channels locked` when both are — and it appears as soon as anything is locked.

### Seeing what is locked

Press that line, or **Locked (N)** beside **My channels**, and the PIN opens a panel that lists what
the lock is hiding: **Locked lists** by name with their channel counts, then **Locked channels** with
the group they came from. Each row has an **Unlock** button that lifts that one lock and nothing else,
and **Unlock everything** at the foot of the panel opens the lot. The panel is behind the PIN because
the names it shows are exactly what the lock is for; once it is open, the digits stay in the page's
memory until you reload, so opening one more row does not ask again.

Locking the list you are watching empties the grid and the tab says the list is locked, because the
page may no longer read it.

The PIN is kept in `settings.json` as a PBKDF2 hash, never as the digits. Two limits are worth being
plain about: the list's address is still in `channels.json` as plain text, so anyone with a Terminal
and your account can read it — this is a curtain for the household, not encryption; and a locked
list whose address cannot be read when the app starts is unknown to the player until the next lock,
so a favourite from the days before the lock could still play. Lock the list again, or remove such a
favourite, if that matters.

### Setting, changing and forgetting the PIN

There is one place for the PIN: under the saved lists in the rail. With no PIN yet it reads **Set a
PIN**; once one exists it reads **Change PIN**, with **Forgot PIN?** beside it.

**Setting it.** Press **Set a PIN**, or simply press a padlock — the first lock is where the PIN gets
chosen. That is the only time locking asks for anything: after it, a padlock on a list or on a card
locks it in one click, with no card in the way.

**Changing it.** **Change PIN** asks for the digits you have now and then the new ones; the old digits
stop working the moment it is saved.

**Forgotten it.** Press **Forgot PIN?** under the saved lists. The card says what it will do — clear the
PIN, open every locked list and channel, leave nothing hidden — and **Reset and open** does exactly
that, with no Terminal and no restart. Set a new PIN whenever you like; the next padlock asks for one.

The reset asks for no digits because the lock is a household curtain, not encryption: `channels.json`
holds each list's address in plain text, so anyone with your account can already read it. What the PIN
buys is that the lists are off the screen and their streams are not served; what the reset buys is a
way back that never costs a saved list.

If Linkgo itself will not start, the same reset runs from outside it. Quit the app first, then paste
this into Terminal and press Return:

```sh
python3 - <<'PY'
import json, pathlib
base = pathlib.Path.home() / "Library" / "Application Support" / "Linkgo"
settings = base / "settings.json"
if settings.exists():
    data = json.loads(settings.read_text())
    data.pop("parental_pin", None)
    settings.write_text(json.dumps(data, indent=2))
lists = base / "channels.json"
if lists.exists():
    data = json.loads(lists.read_text())
    for row in data.get("lists", []):
        row["locked"] = False
    lists.write_text(json.dumps(data, indent=2, ensure_ascii=False))
locked = base / "locked_channels.json"
if locked.exists():
    locked.write_text(json.dumps({"channels": []}, indent=2))
print("PIN cleared, locked lists and channels opened")
PY
```

Open Linkgo again: every list and channel is back, nothing is locked, and the next padlock asks you to
choose a new PIN. Quitting first matters — the app reads `settings.json` as it goes and keeps the
locked addresses in memory, so a reset while it runs is only half a reset.

## Lyrics

While a track plays, the lines button in the player looks the song up on [LRCLIB](https://lrclib.net), a
free, keyless lyrics database, and opens a sheet above the player, headed by the title and artist of
the track the lines belong to. Time-synced lyrics scroll and highlight the line being sung; when the
entry also carries word timings, the words light up one by one as they are sung and the line dims
behind them. Plain-only entries are listed as text. The sheet floats over the page, so the library
keeps its full width while the lyrics are open.

Word timings come from LRCLIB's Lyricsfile records (the ones its site marks as word-synced); most songs
only have line timings, and those simply highlight a line at a time as before.

If the lyrics run ahead of or behind the audio — usually because LRCLIB timed a different master, a
radio edit or a version with a longer intro — use the **−** and **+** buttons beside **Re-check**: each
press moves the lyrics half a second later or earlier, up to ten seconds either way, and the readout
shows the current offset. The offset is saved per file, so it is still there the next time that track
plays (rename the file and it starts from zero again).

The match uses the artist and title tags plus the file's duration, so a track without an artist tag
finds nothing. Downloads often carry the whole video title in the tag, so a leading `Artist - ` and
markers like `(Official Video)`, `[Audio]` or `(Lyrics)` are stripped before the lookup; if the title
tag repeats the artist, edit either one and press **Re-check**. Lookups are cached in
`~/Library/Application Support/Linkgo/lyrics`, which means a track that has been looked up once shows
its lyrics again even with no connection.

A "not found" answer is cached too. If the lyrics were published after Linkgo's first lookup, press
**Re-check** in the lyrics panel — or click the lines button on a track that has no lyrics — to ask
LRCLIB again and replace the saved answer. No files need deleting by hand.

## Editing tags

The pencil button on a row opens the track's tags:

- **Title**, **Artist**, **Album**, **Year** and **Track** — written into the file; the title is what
  the library lists. Clear a field to drop that tag.
- **Cover** — pick a PNG or JPEG to replace the artwork. Leave it empty to keep the current cover.
- **File name** — the name on disk, extension included.

**Save** applies the change. The title cannot be empty, the year must be digits, the track number
looks like `3` or `3/12`, and Linkgo refuses a file name that already exists in `~/Music` rather than
overwriting it. Renaming a file keeps it in the library and keeps playback in sync.

After a save, **Undo last edit** appears beside the filter box: one click puts back the previous tags,
cover and file name. It remembers the most recent edit only, and forgets it when the server restarts.
Tag writing covers mp3, m4a, mp4, flac, ogg and opus files; other formats only get the file name
changed, and cover art can be replaced on mp3, m4a and mp4.

## Import from Downloads

**Import from Downloads** lists audio and video files sitting in `~/Downloads` that Linkgo does not
have yet. Tick the ones you want and press **Import selected** (up to 20 at a time): they are copied
into `~/Music`, so the originals stay in Downloads. A file that is already in the library is skipped
rather than duplicated with a `(2)` suffix. The panel opens with the 30 newest files; press **Show
older files** to load the rest.

This is the quickest way in for files you downloaded by hand, or that a site handed you outside
Linkgo. The first time, macOS asks whether Linkgo may read your Downloads folder — choose **Allow**,
or the panel stays empty. If it was refused once, switch Linkgo on under System Settings › Privacy &
Security › Files and Folders.

## Use Linkgo from your phone

Linkgo can be opened on an iPhone or iPad that shares your Tailscale network. The Mac keeps doing the
work — the same library, the same jobs, the same pictures — and the phone drives it.

The Mac has to stay awake while the phone is using it. Plug it in and leave the lid open; the display
may switch off, the machine keeps serving. Nothing is exposed to the internet, and Linkgo gets no
password of its own: only devices signed in to your tailnet can open the page.

1. Install Tailscale on the Mac and on the phone, signed in to the same tailnet.
2. Open the Tailscale admin console, go to **DNS** and turn on **HTTPS Certificates** the first time.
3. With Linkgo running, run `sh scripts/tailscale-serve.sh` in the Linkgo folder. It prints an address
   like `https://your-mac.tailXXXX.ts.net/`.
4. Open that address in Safari and choose **Share › Add to Home Screen**. The icon opens Linkgo full
   screen, with no browser bars around it.

`sh scripts/tailscale-serve.sh status` shows what is shared at the moment, and
`sh scripts/tailscale-serve.sh stop` turns it off again. Tailscale remembers the share, so it does
not need setting up again after a restart.

### Listening with the screen off

Audio keeps playing when the phone locks or you move to another app, and the lock screen shows the
track with play, pause and skip. Two things make that work, and both are on purpose:

- **The level meter is desktop-only.** It is drawn from a Web Audio graph, and iOS silences a Web
  Audio graph the moment the app leaves the foreground. On the phone the player keeps the plain
  media pipeline, which is the one iOS lets run with the screen locked.
- **The audio element loops, and Linkgo reads the jump back to 0:00 as the end of the track.** iOS
  closes a page's audio session when a track finishes by itself, and in the background it will not
  reopen one — the queue would sit on a paused track until you opened Linkgo again. Because the
  track never really finishes, the session survives and the next track starts on its own.

When the queue reaches its end with repeat off, playback stops there, exactly as it does on the
desktop.

Video cannot keep playing behind a locked screen — iOS stops it. Use **picture in picture** (the
small square button on the clip) and it carries on in its own window, which iOS does allow in the
background.
