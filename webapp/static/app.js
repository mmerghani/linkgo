/* Linkgo — front-end logic: queue polling, library rendering, playback +
   a live level meter driven by the WebAudio analyser. */

const state = {
  mode: "audio",
  items: [],
  jobs: [],
  playing: null,
  filter: "",
  editing: null,
  shuffle: false,
  repeat: "off", // off | all | one
  history: [],
  shuffleBag: [],
};

const $ = (id) => document.getElementById(id);
const form = $("add-form");
const links = $("links");
const goButton = $("go");
const queueList = $("queue");
const trackList = $("tracks");
const emptyNote = $("empty");
const filterInput = $("filter");
const undoButton = $("undo-edit");
const UI_VERSION = (document.querySelector('meta[name="linkgo-ui"]') || {}).content || "";
let versionReload = false;
const lyricsSection = $("lyrics");
const lyricsLines = $("lyrics-lines");
const lyricsStatus = $("lyrics-status");
const lyricsTitle = $("lyrics-title");
const lyricsToggle = $("lyrics-toggle");
const lyricsClose = $("lyrics-close");
const lyricsRecheck = $("lyrics-recheck");
const audioEl = $("audio");
const videoEl = $("video");
const videoSurface = $("video-surface");
const playButton = $("play");
const playShape = $("play-shape");
const prevButton = $("prev");
const nextButton = $("next");
const shuffleButton = $("shuffle");
const repeatButton = $("repeat");
const nowTitle = $("now-title");
const nowMeta = $("now-meta");
const seek = $("seek");
const clock = $("clock");
const meter = $("meter");
const hint = $("hint");

const PLAY_ICON = "M8 5.5v13l11-6.5z";
const PAUSE_ICON = "M7 5h3.5v14H7zm6.5 0H17v14h-3.5z";
const PENCIL_ICON =
  "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z";

/* ------------------------------------------------------------------ helpers */

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clockText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (err) {
    return "link";
  }
}

function formatLabel(item) {
  const name = String(item.name || "");
  const ext = name.includes(".") ? name.split(".").pop() : "";
  return ext ? ext.slice(0, 4).toUpperCase() : "FILE";
}

let clockTimer = null;
let pollTimer = null;
function flash(message, isError = true) {
  hint.textContent = message;
  hint.classList.toggle("intake-error", isError);
  clearTimeout(clockTimer);
  clockTimer = setTimeout(() => {
    hint.textContent = "Enter starts the download. Shift + Enter adds a line.";
    hint.classList.remove("intake-error");
  }, 6000);
}

/* ---------------------------------------------------------------- the queue */

function jobLabel(job) {
  const last = (job.outputs && job.outputs[0]) || "";
  if (last) {
    const name = last.split("/").pop().replace(/\.[^.]+$/, "");
    return name;
  }
  return hostOf(job.url);
}

function jobMeta(job) {
  const source = job.kind === "spotify" ? "Spotify" : job.kind === "ytdlp" ? "yt-dlp" : "link";
  const parts = [source];
  if (job.mode === "video") parts.push("video");
  if (job.status === "queued") parts.push("waiting for a free slot");
  if (job.status === "running") parts.push(`${job.progress || 0}%`);
  if (job.status === "done") parts.push(job.outputs.length ? "saved" : "already in your library");
  if (job.status === "cancelled") parts.push("cancelled");
  if (job.status === "running" && job.line) parts.push(job.line);
  return parts.join(" · ");
}

function jobRow(job) {
  const row = document.createElement("li");
  row.className = "qrow";
  row.dataset.id = job.id;
  row.innerHTML = `
    <div>
      <p class="q-title">${escapeHtml(jobLabel(job))}</p>
      <p class="q-meta"></p>
    </div>
    <button class="q-action" type="button"></button>
    <div class="q-bar"></div>`;
  return row;
}

function paintJob(row, job) {
  row.classList.toggle("is-error", job.status === "error");
  row.classList.toggle("is-done", job.status === "done");

  const title = row.querySelector(".q-title");
  const meta = row.querySelector(".q-meta");
  const bar = row.querySelector(".q-bar");
  const action = row.querySelector(".q-action");

  const label = jobLabel(job);
  if (title.textContent !== label) title.textContent = label;

  const retryHint =
    job.kind === "spotify" || job.kind === "ytdlp"
      ? " Try the link again, or check that it is public."
      : "";
  const text =
    job.status === "error" ? `${job.error || "Download failed"}${retryHint}` : jobMeta(job);
  if (meta.textContent !== text) meta.textContent = text;
  meta.classList.toggle("is-error", job.status === "error");

  const fraction = job.status === "done" ? 1 : (job.progress || 0) / 100;
  bar.style.transform = `scaleX(${fraction})`;

  const finished = ["done", "error", "cancelled"].includes(job.status);
  action.textContent = finished ? "Dismiss" : "Cancel";
  action.dataset.action = finished ? "forget" : "cancel";
}

function renderQueue() {
  const existing = new Map();
  Array.from(queueList.children).forEach((row) => existing.set(row.dataset.id, row));

  state.jobs.forEach((job) => {
    let row = existing.get(job.id);
    if (!row) {
      row = jobRow(job);
      queueList.appendChild(row);
    }
    existing.delete(job.id);
    paintJob(row, job);
  });

  existing.forEach((row) => row.remove());
}

async function pollJobs() {
  try {
    const response = await fetch("/api/jobs");
    if (!response.ok) return;
    const data = await response.json();
    if (data.ui && data.ui !== UI_VERSION && !versionReload) {
      // The server is serving a newer build than this tab loaded: start clean.
      versionReload = true;
      location.reload();
      return;
    }
    const finishedNow = data.jobs.some((job) => {
      const before = state.jobs.find((old) => old.id === job.id);
      return job.status === "done" && (!before || before.status !== "done");
    });
    state.jobs = data.jobs;
    renderQueue();
    if (finishedNow) await loadLibrary();
  } catch (err) {
    /* the server is briefly unreachable while restarting — just retry */
  }
}

/* -------------------------------------------------------------- the library */

function rowMarkup(item) {
  const playing = state.playing && state.playing.path === item.path;
  const editing = Boolean(state.editing && state.editing.path === item.path);
  const cover = item.cover
    ? `<img src="/api/cover?path=${encodeURIComponent(item.path)}" alt="" loading="lazy" decoding="async" width="64" height="64">`
    : `<span class="art-fallback" aria-hidden="true">${escapeHtml(formatLabel(item))}</span>`;
  const album = item.album ? escapeHtml(item.album) : "—";
  const kind = item.kind === "video" ? `<span class="tag">video</span>` : "";
  const duration = Number.isFinite(item.duration) ? clockText(item.duration) : "—";

  const editor = editing
    ? `
      <form class="edit-form">
        <label class="edit-field">
          <span>Title</span>
          <input name="title" type="text" value="${escapeHtml(state.editing.title)}" maxlength="200" autocomplete="off" spellcheck="false">
        </label>
        <label class="edit-field">
          <span>Artist</span>
          <input name="artist" type="text" value="${escapeHtml(state.editing.artist)}" maxlength="200" autocomplete="off" spellcheck="false">
        </label>
        <label class="edit-field">
          <span>Album</span>
          <input name="album" type="text" value="${escapeHtml(state.editing.album)}" maxlength="200" autocomplete="off" spellcheck="false">
        </label>
        <label class="edit-field">
          <span>Year</span>
          <input name="year" type="text" inputmode="numeric" value="${escapeHtml(state.editing.year)}" maxlength="4" autocomplete="off" placeholder="2024">
        </label>
        <label class="edit-field">
          <span>Track</span>
          <input name="track" type="text" inputmode="numeric" value="${escapeHtml(state.editing.track)}" maxlength="7" autocomplete="off" placeholder="3 or 3/12">
        </label>
        <label class="edit-field">
          <span>Cover</span>
          <input name="cover" type="file" accept="image/png,image/jpeg">
        </label>
        <label class="edit-field edit-wide">
          <span>File name</span>
          <input name="filename" type="text" value="${escapeHtml(state.editing.name)}" maxlength="180" autocomplete="off" spellcheck="false">
        </label>
        <div class="edit-actions">
          <button class="edit-save" type="submit">Save</button>
          <button class="edit-cancel" type="button">Cancel</button>
        </div>
        <p class="edit-error" role="status" aria-live="polite"></p>
      </form>`
    : "";

  return `
    <li class="row${playing ? " is-playing" : ""}${editing ? " is-editing" : ""}" data-path="${encodeURIComponent(item.path)}">
      <div class="art">${cover}</div>
      <div>
        <p class="row-title">${escapeHtml(item.title)}</p>
        <p class="row-meta">${escapeHtml(item.artist || "Unknown artist")}${kind}</p>
      </div>
      <div class="row-album">${album}</div>
      <div class="row-duration">${duration}</div>
      <div class="row-actions">
        <button class="row-rename" type="button" aria-label="Rename ${escapeHtml(item.title)}" title="Rename">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="${PENCIL_ICON}" fill="currentColor"/>
          </svg>
        </button>
        <button class="row-play" type="button" data-title="${escapeHtml(item.title)}" aria-label="Play ${escapeHtml(item.title)}">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="${PLAY_ICON}" fill="currentColor"/>
          </svg>
        </button>
        <button class="row-reveal" type="button">Show in Finder</button>
      </div>${editor}
    </li>`;
}

function visibleItems() {
  const term = state.filter.trim().toLowerCase();
  if (!term) return state.items;
  return state.items.filter((item) =>
    `${item.title} ${item.artist} ${item.album} ${item.name}`.toLowerCase().includes(term)
  );
}

function renderLibrary() {
  const items = visibleItems();
  trackList.innerHTML = items.map(rowMarkup).join("");
  paintRowPlayState();

  if (!state.items.length) {
    emptyNote.hidden = false;
    emptyNote.textContent =
      "Nothing in the crate yet. Paste a link above — Spotify, YouTube, TikTok, Instagram and the rest all work.";
  } else if (!items.length) {
    emptyNote.hidden = false;
    emptyNote.textContent = `No files match “${state.filter.trim()}”.`;
  } else {
    emptyNote.hidden = true;
  }
}

function startEditing(item) {
  state.editing = {
    path: item.path,
    title: item.title,
    artist: item.artist || "",
    album: item.album || "",
    year: item.year || "",
    track: item.track || "",
    name: item.name,
  };
  renderLibrary();
  const row = Array.from(trackList.children).find(
    (node) => node.dataset.path === encodeURIComponent(item.path)
  );
  if (!row) return;
  const field = row.querySelector(".edit-field input");
  if (field) {
    field.focus();
    field.select();
  }
  row.scrollIntoView({ block: "nearest" });
}

async function submitEdit(form) {
  const row = form.closest(".row");
  if (!row) return;
  const path = decodeURIComponent(row.dataset.path);
  const title = form.elements.title.value.trim();
  const filename = form.elements.filename.value.trim();
  const artist = form.elements.artist.value.trim();
  const album = form.elements.album.value.trim();
  const year = form.elements.year.value.trim();
  const track = form.elements.track.value.trim();
  const coverInput = form.elements.cover;
  const coverFile = coverInput && coverInput.files ? coverInput.files[0] : null;
  const errorSlot = form.querySelector(".edit-error");
  const saveButton = form.querySelector(".edit-save");

  if (!title) {
    errorSlot.textContent = "The title cannot be empty.";
    form.elements.title.focus();
    return;
  }

  saveButton.disabled = true;
  saveButton.setAttribute("aria-busy", "true");
  try {
    const response = await fetch("/api/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, title, filename, artist, album, year, track }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      errorSlot.textContent = data.detail || "Could not save that change.";
      return;
    }
    applyRename(path, data);
    if (coverFile) {
      try {
        await saveCover(data.path, coverFile);
      } catch (err) {
        flash(err.message || "The cover could not be saved.");
      }
      await loadLibrary();
    }
    refreshUndo();
  } catch (err) {
    errorSlot.textContent = "Could not reach the local server.";
  } finally {
    saveButton.disabled = false;
    saveButton.removeAttribute("aria-busy");
  }
}

function applyRename(oldPath, data) {
  const item = state.items.find((entry) => entry.path === oldPath);
  const playing = Boolean(item && state.playing && state.playing.path === oldPath);

  if (item) {
    item.path = data.path;
    item.name = data.name;
    item.title = data.title;
    if (typeof data.artist === "string") item.artist = data.artist;
    if (typeof data.album === "string") item.album = data.album;
    if (typeof data.year === "string") item.year = data.year;
    if (typeof data.track === "string") item.track = data.track;
  }
  state.editing = null;

  if (playing && item) {
    const media = currentMedia();
    const at = media ? media.currentTime : 0;
    const resume = Boolean(media && !media.paused);
    state.playing = item;
    nowTitle.textContent = item.title;
    if (media) {
      const restore = () => {
        media.removeEventListener("loadedmetadata", restore);
        try {
          media.currentTime = at;
        } catch (err) {
          /* some containers refuse an early seek — playback still resumes */
        }
        if (resume) media.play().catch(() => {});
      };
      media.addEventListener("loadedmetadata", restore);
      media.src = `/api/stream?path=${encodeURIComponent(item.path)}`;
    }
  }

  renderLibrary();
}

async function loadLibrary() {
  try {
    const response = await fetch("/api/library");
    if (!response.ok) return;
    const data = await response.json();
    const changed = JSON.stringify(data.items) !== JSON.stringify(state.items);
    state.items = data.items;
    $("file-count").textContent = `${data.items.length} ${data.items.length === 1 ? "file" : "files"}`;
    // never rebuild the list under an open rename panel: it would eat the typing
    if (changed && !state.editing) renderLibrary();
  } catch (err) {
    /* ignore, next poll retries */
  }
}

/* ------------------------------------------------------------------ playback */

let audioContext = null;
let analyser = null;
let samples = null;
let rafId = null;

function hookAnalyser(element) {
  if (!window.AudioContext && !window.webkitAudioContext) return;
  if (!audioContext) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioContext = new Ctx();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.72;
    samples = new Uint8Array(analyser.frequencyBinCount);
    analyser.connect(audioContext.destination);
  }
  if (!element.dataset.hooked) {
    const source = audioContext.createMediaElementSource(element);
    source.connect(analyser);
    element.dataset.hooked = "1";
  }
  if (audioContext.state === "suspended") audioContext.resume();
}

function currentMedia() {
  if (!state.playing) return null;
  return state.playing.kind === "video" ? videoEl : audioEl;
}

function setTransport(playing) {
  playShape.setAttribute("d", playing ? PAUSE_ICON : PLAY_ICON);
  playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
  paintRowPlayState();
}

/* The row button mirrors the transport: pause on the track that is actually
   sounding, play everywhere else. */
function paintRowPlayState() {
  const media = currentMedia();
  const running = Boolean(media) && !media.paused;
  const current = state.playing ? encodeURIComponent(state.playing.path) : null;
  Array.from(trackList.querySelectorAll(".row-play")).forEach((button) => {
    const row = button.closest(".row");
    const isCurrent = Boolean(current) && Boolean(row) && row.dataset.path === current;
    const showPause = isCurrent && running;
    const shape = button.querySelector("path");
    if (shape) shape.setAttribute("d", showPause ? PAUSE_ICON : PLAY_ICON);
    const title = isCurrent ? state.playing.title : button.dataset.title || "";
    button.setAttribute("aria-label", `${showPause ? "Pause" : "Play"} ${title}`.trim());
  });
}

function startItem(item, autoplay = true, remember = true) {
  const media = item.kind === "video" ? videoEl : audioEl;
  const other = item.kind === "video" ? audioEl : videoEl;
  other.pause();

  if (remember && state.playing && state.playing.path !== item.path) {
    state.history.push(state.playing.path);
    if (state.history.length > 50) state.history.shift();
  }
  state.shuffleBag = state.shuffleBag.filter((path) => path !== item.path);

  if (!state.playing || state.playing.path !== item.path) {
    media.src = `/api/stream?path=${encodeURIComponent(item.path)}`;
  }

  videoSurface.hidden = item.kind !== "video";
  state.playing = item;
  loadLyrics(item);

  nowTitle.textContent = item.title;
  nowMeta.textContent = [item.artist, item.album].filter(Boolean).join(" — ") || item.name;
  playButton.disabled = false;
  prevButton.disabled = false;
  nextButton.disabled = false;
  seek.disabled = false;

  hookAnalyser(media);
  if (autoplay) {
    media.play().catch(() => {
      /* autoplay blocked: the transport button stays available */
    });
  }

  Array.from(trackList.children).forEach((row) => {
    row.classList.toggle("is-playing", row.dataset.path === encodeURIComponent(item.path));
  });
  paintRowPlayState();
}

function togglePlayback() {
  const media = currentMedia();
  if (!media) {
    const queue = visibleItems();
    if (queue.length) startItem(queue[0]);
    return;
  }
  if (media.paused) {
    hookAnalyser(media);
    media.play().catch(() => {});
  } else {
    media.pause();
  }
}

/* ------------------------------------------------------------ play order */

function queueNow() {
  return visibleItems();
}

function indexInQueue(path) {
  return queueNow().findIndex((item) => item.path === path);
}

function shuffledPaths(queue, exclude) {
  const paths = queue.map((item) => item.path).filter((path) => path !== exclude);
  for (let index = paths.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [paths[index], paths[swap]] = [paths[swap], paths[index]];
  }
  return paths;
}

function nextTrack({ fromEnded = false } = {}) {
  const queue = queueNow();
  if (!queue.length) return;

  if (!state.playing) {
    startItem(queue[0]);
    return;
  }

  const index = indexInQueue(state.playing.path);

  if (state.shuffle) {
    const current = state.playing.path;
    state.shuffleBag = state.shuffleBag.filter(
      (path) => path !== current && queue.some((item) => item.path === path)
    );
    if (!state.shuffleBag.length) {
      // a shuffled pass through the list; with repeat off it stops at the end
      if (fromEnded && state.repeat === "off") return;
      state.shuffleBag = shuffledPaths(queue, current);
    }
    const path = state.shuffleBag.shift();
    const pick = queue.find((item) => item.path === path);
    if (pick) startItem(pick);
    return;
  }

  if (index === -1) {
    startItem(queue[0]);
    return;
  }

  if (index + 1 < queue.length) {
    startItem(queue[index + 1]);
    return;
  }

  // at the end of the list: loop when repeating, stop when a track just ended,
  // and wrap when the listener asked for the next track on purpose
  if (state.repeat === "all" || !fromEnded) {
    startItem(queue[0]);
  }
}

function previousTrack() {
  const queue = queueNow();
  if (!queue.length) return;

  while (state.history.length) {
    const path = state.history.pop();
    const item = queue.find((entry) => entry.path === path);
    if (item) {
      startItem(item, true, false);
      return;
    }
  }

  if (!state.playing) {
    startItem(queue[queue.length - 1]);
    return;
  }

  const index = indexInQueue(state.playing.path);
  if (index > 0) startItem(queue[index - 1], true, false);
  else if (state.repeat === "all") startItem(queue[queue.length - 1], true, false);
}

function replayCurrent() {
  const media = currentMedia();
  if (!media) return;
  try {
    media.currentTime = 0;
  } catch (err) {
    /* not seekable yet — play() will still restart it */
  }
  hookAnalyser(media);
  media.play().catch(() => {});
}

function paintShuffle() {
  shuffleButton.setAttribute("aria-pressed", String(state.shuffle));
  shuffleButton.setAttribute("aria-label", state.shuffle ? "Shuffle on" : "Shuffle off");
  shuffleButton.title = state.shuffle ? "Shuffle: on" : "Shuffle: off";
}

function paintRepeat() {
  const labels = { off: "Repeat off", all: "Repeat all", one: "Repeat one" };
  repeatButton.dataset.mode = state.repeat;
  repeatButton.setAttribute("aria-pressed", String(state.repeat !== "off"));
  repeatButton.setAttribute("aria-label", labels[state.repeat]);
  repeatButton.title = `Repeat: ${state.repeat}`;
}

/* --------------------------------------------------------------- lyrics */

let lyricsPreferred = true;
let lyricsCurrentLine = -1;
let lyricsTimes = [];
let lyricsRequest = 0;
let lyricsPath = null;
let lyricsMissed = false;

function setLyricsOpen(open) {
  lyricsPreferred = open;
  lyricsSection.hidden = !open;
  lyricsToggle.setAttribute("aria-pressed", String(open));
  lyricsToggle.setAttribute("aria-label", open ? "Hide lyrics" : "Show lyrics");
  lyricsToggle.disabled = !state.playing;
}

function paintLyrics(time) {
  if (lyricsSection.hidden || !lyricsTimes.length) return;
  let index = -1;
  for (let cursor = 0; cursor < lyricsTimes.length; cursor += 1) {
    if (lyricsTimes[cursor] <= time + 0.25) index = cursor;
    else break;
  }
  if (index === lyricsCurrentLine) return;
  const rows = lyricsLines.children;
  if (rows[lyricsCurrentLine]) rows[lyricsCurrentLine].classList.remove("is-current");
  lyricsCurrentLine = index;
  if (rows[index]) {
    rows[index].classList.add("is-current");
    rows[index].scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

function hideLyricsPanel() {
  lyricsSection.hidden = true;
  lyricsToggle.setAttribute("aria-pressed", "false");
  lyricsToggle.setAttribute("aria-label", "Show lyrics");
}

async function loadLyrics(item, { refresh = false, force = false } = {}) {
  const ticket = (lyricsRequest += 1);
  lyricsTimes = [];
  lyricsCurrentLine = -1;
  lyricsLines.innerHTML = "";
  lyricsPath = item.path;
  lyricsTitle.textContent = item.title;
  lyricsStatus.textContent = refresh ? "Asking LRCLIB again…" : "Looking for lyrics…";
  lyricsToggle.disabled = false;
  lyricsRecheck.disabled = true;
  try {
    const query = `/api/lyrics?path=${encodeURIComponent(item.path)}${refresh ? "&refresh=1" : ""}`;
    const response = await fetch(query);
    const data = await response.json().catch(() => ({}));
    if (ticket !== lyricsRequest) return;
    if (!response.ok) throw new Error(data.detail || "Could not look up lyrics.");
    if (!data.found) {
      lyricsMissed = true;
      lyricsStatus.textContent =
        data.reason === "offline"
          ? "Could not reach LRCLIB. Try Re-check when you are back online."
          : data.reason === "no-artist"
            ? "Linkgo needs an artist tag to find lyrics — add one with the pencil, then Re-check."
            : "No lyrics for this track on LRCLIB yet. If it was published since, press Re-check.";
      if (force) setLyricsOpen(true);
      else hideLyricsPanel();
      return;
    }
    lyricsMissed = false;
    const plain = (data.plain || "").split("\n");
    const lines = data.synced ? data.lines : plain;
    lyricsTimes = data.synced ? data.lines.map((line) => line.time) : [];
    lyricsLines.innerHTML = lines
      .map((line) => `<li>${escapeHtml((data.synced ? line.text : line) || "♪")}</li>`)
      .join("");
    lyricsStatus.textContent = data.synced
      ? `${data.artist || item.artist} · ${data.title || item.title} — synced lyrics from ${data.source || "LRCLIB"}.`
      : `${data.artist || item.artist} · ${data.title || item.title} — lyrics from ${data.source || "LRCLIB"} (not time-synced).`;
    setLyricsOpen(force ? true : lyricsPreferred);
    paintLyrics(currentMedia() ? currentMedia().currentTime : 0);
  } catch (err) {
    if (ticket !== lyricsRequest) return;
    lyricsStatus.textContent = err.message || "Could not look up lyrics.";
    if (force) setLyricsOpen(true);
    else hideLyricsPanel();
  } finally {
    if (ticket === lyricsRequest) lyricsRecheck.disabled = false;
  }
}

function recheckLyrics() {
  if (!state.playing) return;
  loadLyrics(state.playing, { refresh: true, force: true });
}

lyricsToggle.addEventListener("click", () => {
  if (!lyricsSection.hidden) {
    setLyricsOpen(false);
    return;
  }
  if (!state.playing) return;
  // Opening the panel by hand is also how you retry a track that had no lyrics:
  // it re-asks LRCLIB instead of replaying the saved "nothing found" answer.
  if (lyricsPath === state.playing.path && !lyricsMissed && lyricsLines.children.length) {
    setLyricsOpen(true);
    paintLyrics(currentMedia() ? currentMedia().currentTime : 0);
    return;
  }
  loadLyrics(state.playing, { refresh: true, force: true });
});

lyricsRecheck.addEventListener("click", recheckLyrics);
lyricsClose.addEventListener("click", () => setLyricsOpen(false));

function refreshClock() {
  const media = currentMedia();
  if (!media) {
    clock.textContent = "0:00 / 0:00";
    return;
  }
  const duration = Number.isFinite(media.duration) ? media.duration : 0;
  clock.textContent = `${clockText(media.currentTime)} / ${clockText(duration)}`;
  if (duration > 0 && document.activeElement !== seek) {
    seek.value = String(Math.round((media.currentTime / duration) * 1000));
  }
  paintLyrics(media.currentTime);
}

[audioEl, videoEl].forEach((media) => {
  media.addEventListener("play", () => {
    setTransport(true);
    if (!rafId) rafId = requestAnimationFrame(drawMeter);
  });
  media.addEventListener("pause", () => setTransport(false));
  media.addEventListener("ended", () => {
    refreshClock();
    if (media !== currentMedia()) return;
    if (state.repeat === "one") {
      replayCurrent();
      return;
    }
    setTransport(false);
    nextTrack({ fromEnded: true });
  });
  media.addEventListener("timeupdate", refreshClock);
  media.addEventListener("loadedmetadata", refreshClock);
  media.addEventListener("error", () => {
    if (media.getAttribute("src")) flash("That file could not be played. It may still be downloading.");
  });
});

seek.addEventListener("input", () => {
  const media = currentMedia();
  if (!media || !Number.isFinite(media.duration) || media.duration <= 0) return;
  media.currentTime = (Number(seek.value) / 1000) * media.duration;
});

playButton.addEventListener("click", togglePlayback);
prevButton.addEventListener("click", previousTrack);
nextButton.addEventListener("click", () => nextTrack());

shuffleButton.addEventListener("click", () => {
  state.shuffle = !state.shuffle;
  state.shuffleBag = [];
  paintShuffle();
});

repeatButton.addEventListener("click", () => {
  state.repeat = { off: "all", all: "one", one: "off" }[state.repeat];
  paintRepeat();
});

paintShuffle();
paintRepeat();

/* Space plays/pauses and the arrows seek, unless you are typing somewhere or
   a button is focused (Space has to keep activating it). */
function isTypingTarget(node) {
  if (!node || node === document.body) return false;
  if (node.isContentEditable) return true;
  return Boolean(node.closest("input, textarea, select, [contenteditable='true']"));
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key !== " " && event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (isTypingTarget(event.target)) return;
  if (event.target && event.target.closest && event.target.closest("button, a, [role='button'], [role='radio']")) return;

  if (event.key === " ") {
    event.preventDefault();
    togglePlayback();
    return;
  }

  const media = currentMedia();
  if (!media || !Number.isFinite(media.duration) || media.duration <= 0) return;
  event.preventDefault();
  const step = event.key === "ArrowRight" ? 5 : -5;
  media.currentTime = Math.min(Math.max(0, media.currentTime + step), Math.max(0, media.duration - 0.2));
  refreshClock();
});

/* --------------------------------------------------------------- level meter */

const meterCtx = meter.getContext("2d");
const METER_W = 240;
const METER_H = 40;
const BAR_COUNT = 34;
let idleDrawn = false;
let meterGradient = null;

function sizeMeter() {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  meter.width = METER_W * ratio;
  meter.height = METER_H * ratio;
  meterCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  idleDrawn = false;
  meterGradient = null;
}

/* rounded column, so the bars read as polished pills rather than raw blocks */
function fillBar(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  meterCtx.beginPath();
  meterCtx.moveTo(x, y + height);
  meterCtx.lineTo(x, y + r);
  meterCtx.quadraticCurveTo(x, y, x + r, y);
  meterCtx.lineTo(x + width - r, y);
  meterCtx.quadraticCurveTo(x + width, y, x + width, y + r);
  meterCtx.lineTo(x + width, y + height);
  meterCtx.closePath();
  meterCtx.fill();
}

function paintBars(levels) {
  meterCtx.clearRect(0, 0, METER_W, METER_H);
  const gap = 3;
  const barWidth = (METER_W - gap * (BAR_COUNT - 1)) / BAR_COUNT;
  const radius = barWidth / 2;

  if (!meterGradient) {
    meterGradient = meterCtx.createLinearGradient(0, METER_H, 0, 0);
    meterGradient.addColorStop(0, "#0d7a3f");
    meterGradient.addColorStop(0.5, "#1ed760");
    meterGradient.addColorStop(1, "#c8ffdd");
  }

  for (let index = 0; index < BAR_COUNT; index += 1) {
    const level = levels ? Math.min(1, Math.max(0.05, levels[index])) : 0;
    const height = Math.max(3, level * METER_H);
    const x = index * (barWidth + gap);
    const y = METER_H - height;

    if (!levels) {
      /* resting state: a quiet dotted line of green stubs */
      meterCtx.globalAlpha = 0.26;
      meterCtx.fillStyle = "#1ed760";
      fillBar(x, y, barWidth, height, radius);
      continue;
    }

    meterCtx.globalAlpha = 1;
    meterCtx.fillStyle = meterGradient;
    meterCtx.shadowColor = "rgba(30, 215, 96, 0.45)";
    meterCtx.shadowBlur = 7;
    fillBar(x, y, barWidth, height, radius);
  }

  meterCtx.shadowBlur = 0;
  meterCtx.globalAlpha = 1;
}

function drawMeter() {
  const media = currentMedia();
  const active = media && !media.paused && analyser && samples;

  if (!active) {
    if (!idleDrawn) {
      paintBars(null);
      idleDrawn = true;
    }
    rafId = null;
    return;
  }

  analyser.getByteFrequencyData(samples);
  const bucket = Math.floor(samples.length / BAR_COUNT);
  const levels = [];
  for (let index = 0; index < BAR_COUNT; index += 1) {
    let sum = 0;
    const start = index * bucket;
    for (let offset = 0; offset < bucket; offset += 1) sum += samples[start + offset] || 0;
    const average = sum / Math.max(bucket, 1) / 255;
    levels.push(Math.pow(average, 0.85));
  }
  paintBars(levels);
  idleDrawn = false;
  rafId = requestAnimationFrame(drawMeter);
}

sizeMeter();
paintBars(null);
window.addEventListener("resize", () => {
  sizeMeter();
  paintBars(null);
});

/* -------------------------------------------------------------- interactions */

document.querySelectorAll(".mode").forEach((button) => {
  button.addEventListener("click", () => {
    state.mode = button.dataset.mode === "video" ? "video" : "audio";
    document.querySelectorAll(".mode").forEach((other) => {
      const active = other === button;
      other.classList.toggle("is-on", active);
      other.setAttribute("aria-checked", String(active));
    });
  });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const urls = links.value.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!urls.length) {
    flash("Paste a link first — a Spotify track, a YouTube video, a TikTok, anything.");
    links.focus();
    return;
  }

  goButton.disabled = true;
  goButton.setAttribute("aria-busy", "true");
  try {
    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls, mode: state.mode }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      flash(data.detail || "That link could not be queued.");
      return;
    }
    links.value = "";
    links.focus();
    await pollJobs();
  } catch (err) {
    flash("Could not reach the local server. Is it still running?");
  } finally {
    goButton.disabled = false;
    goButton.removeAttribute("aria-busy");
  }
});

links.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

queueList.addEventListener("click", async (event) => {
  const button = event.target.closest(".q-action");
  if (!button) return;
  const row = button.closest(".qrow");
  const id = row.dataset.id;
  const forget = button.dataset.action === "forget";
  try {
    await fetch(`/api/jobs/${id}${forget ? "" : "/cancel"}`, { method: forget ? "DELETE" : "POST" });
  } catch (err) {
    flash("Could not reach the local server.");
  }
  pollJobs();
});

trackList.addEventListener("click", async (event) => {
  const row = event.target.closest(".row");
  if (!row) return;
  const path = decodeURIComponent(row.dataset.path);
  const item = state.items.find((entry) => entry.path === path);
  if (!item) return;

  if (event.target.closest(".edit-cancel")) {
    state.editing = null;
    renderLibrary();
    return;
  }

  if (event.target.closest(".edit-form")) return;

  if (event.target.closest(".row-rename")) {
    startEditing(item);
    return;
  }

  if (event.target.closest(".row-reveal")) {
    fetch("/api/reveal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    }).catch(() => flash("Could not reach the local server."));
    return;
  }

  const media = item.kind === "video" ? videoEl : audioEl;
  const same = state.playing && state.playing.path === item.path;
  if (same && !media.paused) {
    media.pause();
  } else {
    startItem(item);
  }
});

trackList.addEventListener("submit", (event) => {
  const form = event.target.closest(".edit-form");
  if (!form) return;
  event.preventDefault();
  submitEdit(form);
});

trackList.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!event.target.closest(".edit-form")) return;
  event.preventDefault();
  state.editing = null;
  renderLibrary();
});

filterInput.addEventListener("input", () => {
  state.filter = filterInput.value;
  state.editing = null;
  renderLibrary();
});

/* ------------------------------------------------------------ tag undo */

async function saveCover(path, file) {
  const response = await fetch(`/api/cover?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "Could not save the cover.");
  }
}

async function refreshUndo() {
  try {
    const response = await fetch("/api/undo");
    const data = await response.json().catch(() => ({}));
    undoButton.hidden = !data.available;
    undoButton.title = data.available ? `Undo the edit of “${data.title}”` : "";
  } catch (err) {
    undoButton.hidden = true;
  }
}

undoButton.addEventListener("click", async () => {
  undoButton.disabled = true;
  try {
    const response = await fetch("/api/undo", { method: "POST" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not undo that edit.");
    flash(`Undid the last edit — “${data.title}” is back as it was.`, false);
    await loadLibrary();
    renderLibrary();
  } catch (err) {
    flash(err.message || "Could not undo that edit.");
  } finally {
    undoButton.disabled = false;
    refreshUndo();
  }
});

refreshUndo();

/* ---------------------------------------------------------- tab recorder */

const recorderSection = $("recorder");
const recordStatus = $("record-status");
let activeRecorder = null;
let recordStream = null;
let recordChunks = [];
let recordTicker = null;
let recordStartedAt = 0;

const captureConstraints = {
  channelCount: 2,
  sampleRate: 48000,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

$("record-tab").addEventListener("click", () => {
  recorderSection.hidden = false;
  recordStatus.textContent = "";
  $("record-title").focus();
});

$("recorder-close").addEventListener("click", () => {
  if (activeRecorder && activeRecorder.state === "recording") {
    recordStatus.textContent = "Stop the recording before closing.";
    return;
  }
  recorderSection.hidden = true;
});

async function startRecording() {  recordStatus.textContent = "";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    recordStatus.textContent = "This browser cannot capture a tab. Use Chrome.";
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: captureConstraints });
  } catch (err) {
    recordStatus.textContent = "Recording was cancelled.";
    return;
  }

  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length) {
    stream.getTracks().forEach((track) => track.stop());
    recordStatus.textContent = "No sound came through. Pick the tab again and tick “Also share tab audio”.";
    return;
  }

  stream.getVideoTracks().forEach((track) => track.stop()); // sound only
  const [track] = audioTracks;
  try {
    // Chrome's default tab path is the mono voice-call pipeline; ask for plain stereo.
    await track.applyConstraints(captureConstraints);
  } catch (err) {
    /* keep whatever Chrome handed us */
  }
  const settings = track.getSettings ? track.getSettings() : {};
  recordStream = stream;
  recordChunks = [];
  activeRecorder = new MediaRecorder(new MediaStream(audioTracks), {
    mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm",
    audioBitsPerSecond: 256000,
  });
  activeRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size) recordChunks.push(event.data);
  };
  activeRecorder.onstop = () => saveRecording();
  activeRecorder.start(1000);

  recordStartedAt = Date.now();
  recordTicker = setInterval(() => {
    const seconds = Math.round((Date.now() - recordStartedAt) / 1000);
    $("record-clock").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }, 500);

  $("record-start").hidden = true;
  $("record-stop").hidden = false;
  const khz = settings.sampleRate ? Math.round(settings.sampleRate / 1000) : 48;
  const channels = settings.channelCount === 2 ? "stereo" : "mono";
  recordStatus.textContent = `Recording ${khz} kHz ${channels} — start the song in the shared tab.`;
  if (channels === "mono") {
    recordStatus.textContent += " Chrome gave a single channel, so this take will sound narrow.";
  }
  audioTracks[0].addEventListener("ended", stopRecording);
}

function stopRecording() {
  if (!activeRecorder || activeRecorder.state !== "recording") return;
  activeRecorder.stop();
  if (recordStream) recordStream.getTracks().forEach((track) => track.stop());
  if (recordTicker) clearInterval(recordTicker);
  recordTicker = null;
  recordStartedAt = 0;
  $("record-clock").textContent = "";
  $("record-start").hidden = false;
  $("record-stop").hidden = true;
  recordStatus.textContent = "Saving the take…";
}

async function saveRecording() {
  const blob = new Blob(recordChunks, { type: "audio/webm" });
  recordChunks = [];
  if (blob.size < 4096) {
    recordStatus.textContent = "That take was too short to save.";
    return;
  }
  const params = new URLSearchParams({
    title: $("record-title").value.trim(),
    artist: $("record-artist").value.trim(),
  });
  try {
    const response = await fetch(`/api/record?${params}`, {
      method: "POST",
      headers: { "Content-Type": "audio/webm" },
      body: blob,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      recordStatus.textContent = data.detail || "Could not save that recording.";
      return;
    }
    recordStatus.textContent = `Saved “${data.title}” to your Music folder.`;
    await loadLibrary();
  } catch (err) {
    recordStatus.textContent = "Could not reach the local server.";
  }
}

$("record-start").addEventListener("click", startRecording);
$("record-stop").addEventListener("click", stopRecording);

/* --------------------------------------------------------- downloads panel */

const importsSection = $("imports");
const importsList = $("imports-list");
const importsNote = $("imports-note");
const importButton = $("import-go");
const importMore = $("import-more");
let importsShown = 0;
let importsTotal = 0;

function sizeText(bytes) {
  if (!bytes) return "";
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 1 ? `${megabytes.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function importRow(file) {
  return `
      <li class="import-row">
        <label>
          <input type="checkbox" name="import-file" value="${escapeHtml(file.name)}"${file.kind === "audio" ? " checked" : ""}>
          <span class="import-name">${escapeHtml(file.name)}</span>
          <span class="import-meta">${file.kind} · ${sizeText(file.size)}</span>
        </label>
      </li>`;
}

function syncImportsNote() {
  if (!importsTotal) {
    importsNote.textContent =
      "Nothing new in Downloads. Save a file there from any site, then open this panel again.";
    importButton.disabled = true;
    importMore.hidden = true;
    return;
  }
  importsNote.textContent =
    importsShown < importsTotal
      ? `Showing ${importsShown} of ${importsTotal} files in Downloads that Linkgo does not have yet. Tick what you want, then import.`
      : `${importsTotal} file${importsTotal === 1 ? "" : "s"} in Downloads that Linkgo does not have yet. Tick what you want, then import.`;
  importButton.disabled = false;
  const older = importsTotal - importsShown;
  importMore.hidden = older <= 0;
  importMore.textContent = `Show ${older} older file${older === 1 ? "" : "s"}`;
}

function renderImports(files, total, append = false) {
  importsTotal = total || files.length;
  if (!append || !importsTotal) {
    importsList.innerHTML = "";
    importsShown = 0;
  }
  if (importsTotal) {
    importsList.insertAdjacentHTML("beforeend", files.map(importRow).join(""));
    importsShown += files.length;
  }
  syncImportsNote();
}

async function openImports() {
  closePanels();
  importsSection.hidden = false;
  importsList.innerHTML = `<li class="import-row import-empty">Reading Downloads…</li>`;
  importsNote.textContent = "Audio and video in your Downloads folder that Linkgo does not have yet.";
  importButton.disabled = true;
  try {
    const response = await fetch("/api/downloads");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not read Downloads.");
    renderImports(data.files || [], data.total, false);
  } catch (err) {
    importsList.innerHTML = "";
    importsNote.textContent = err.message || "Could not read Downloads.";
  }
}

$("import-downloads").addEventListener("click", () => {
  openImports();
});

$("import-close").addEventListener("click", () => {
  importsSection.hidden = true;
});

/* ------------------------------------------------------- library folders */

const foldersSection = $("folders");
const foldersList = $("folders-list");
const foldersNote = $("folders-note");
const duplicatesSection = $("duplicates");
const duplicatesList = $("duplicates-list");
const duplicatesNote = $("duplicates-note");
const duplicatesTrash = $("duplicates-trash");

function closePanels() {
  importsSection.hidden = true;
  foldersSection.hidden = true;
  duplicatesSection.hidden = true;
}

function folderRow(folder) {
  const count = Number(folder.count) || 0;
  return `
      <li class="import-row">
        <label>
          <input type="checkbox" name="library-folder" value="${escapeHtml(folder.path)}"${folder.included ? " checked" : ""}${folder.inherited ? " disabled" : ""}>
          <span class="import-name">${escapeHtml(folder.path)}</span>
          <span class="import-meta">${count} file${count === 1 ? "" : "s"}</span>
        </label>
      </li>`;
}

async function openFolders() {
  closePanels();
  foldersSection.hidden = false;
  foldersList.innerHTML = "";
  foldersNote.textContent = "Reading folders…";
  try {
    const response = await fetch("/api/folders");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not read the folders.");
    const rows = data.folders || [];
    foldersNote.textContent = rows.length
      ? "Folders under ~/Music that hold audio or video. Untick one to leave it — and everything inside it — out of the library."
      : "Nothing but files at the top of ~/Music, so there is no folder to switch off.";
    foldersList.innerHTML = rows.map(folderRow).join("");
  } catch (err) {
    foldersNote.textContent = err.message || "Could not read the folders.";
  }
}

foldersList.addEventListener("change", async (event) => {
  const input = event.target.closest('input[name="library-folder"]');
  if (!input) return;
  input.disabled = true;
  try {
    const response = await fetch("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: input.value, included: input.checked }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not change that folder.");
    await loadLibrary();
    await openFolders();
  } catch (err) {
    input.checked = !input.checked;
    input.disabled = false;
    foldersNote.textContent = err.message || "Could not change that folder.";
  }
});

$("open-folders").addEventListener("click", openFolders);
$("folders-close").addEventListener("click", () => {
  foldersSection.hidden = true;
});

/* ------------------------------------------------------------ duplicates */

function duplicateRow(file) {
  const megabytes = (file.size || 0) / (1024 * 1024);
  const size = megabytes >= 1 ? `${megabytes.toFixed(1)} MB` : `${Math.max(1, Math.round(megabytes * 1024))} KB`;
  const who = file.artist ? `${escapeHtml(file.artist)} · ` : "";
  return `
      <li class="dup-row">
        <label>
          <input type="checkbox" name="duplicate-file" value="${escapeHtml(file.path)}">
          <span class="import-name">${escapeHtml(file.path)}</span>
          <span class="import-meta">${who}${size}</span>
        </label>
      </li>`;
}

function duplicateGroup(group) {
  const files = group.files || [];
  const reason = group.reason === "identical" ? "identical files" : "same title and length";
  return `
      <li class="dup-group">
        <p class="dup-head">${files.length} copies · ${reason}</p>
        <ul class="dup-files">${files.map(duplicateRow).join("")}</ul>
      </li>`;
}

function paintTrashButton() {
  const count = duplicatesList.querySelectorAll('input[name="duplicate-file"]:checked').length;
  duplicatesTrash.disabled = count === 0;
  duplicatesTrash.textContent = count
    ? `Move ${count} file${count === 1 ? "" : "s"} to Trash`
    : "Move selected to Trash";
}

async function openDuplicates() {
  closePanels();
  duplicatesSection.hidden = false;
  duplicatesList.innerHTML = "";
  duplicatesTrash.disabled = true;
  duplicatesNote.textContent = "Comparing files…";
  try {
    const response = await fetch("/api/duplicates");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not look for duplicates.");
    const groups = data.groups || [];
    duplicatesNote.textContent = groups.length
      ? `${groups.length} group${groups.length === 1 ? "" : "s"} across ${data.scanned} files. Tick the copies to remove; they go to the Trash, so nothing is lost.`
      : `No duplicates among ${data.scanned} files.`;
    duplicatesList.innerHTML = groups.map(duplicateGroup).join("");
    paintTrashButton();
  } catch (err) {
    duplicatesNote.textContent = err.message || "Could not look for duplicates.";
  }
}

duplicatesList.addEventListener("change", paintTrashButton);

duplicatesTrash.addEventListener("click", async () => {
  const paths = [...duplicatesList.querySelectorAll('input[name="duplicate-file"]:checked')].map(
    (input) => input.value
  );
  if (!paths.length) return;
  duplicatesTrash.disabled = true;
  try {
    const response = await fetch("/api/trash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not move those files.");
    const moved = (data.moved || []).length;
    flash(`Moved ${moved} file${moved === 1 ? "" : "s"} to the Trash.`, false);
    await loadLibrary();
    await openDuplicates();
  } catch (err) {
    flash(err.message || "Could not move those files.");
    duplicatesTrash.disabled = false;
  }
});

$("open-duplicates").addEventListener("click", openDuplicates);
$("duplicates-close").addEventListener("click", () => {
  duplicatesSection.hidden = true;
});

importMore.addEventListener("click", async () => {
  importMore.disabled = true;
  try {
    const response = await fetch(`/api/downloads?offset=${importsShown}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not read Downloads.");
    renderImports(data.files || [], data.total, true);
  } catch (err) {
    importsNote.textContent = err.message || "Could not read Downloads.";
  } finally {
    importMore.disabled = false;
  }
});

importButton.addEventListener("click", async () => {
  const names = Array.from(importsList.querySelectorAll('input[name="import-file"]:checked')).map(
    (input) => input.value
  );
  if (!names.length) {
    importsNote.textContent = "Tick the files you want to bring into Linkgo.";
    return;
  }

  importButton.disabled = true;
  importButton.setAttribute("aria-busy", "true");
  try {
    const response = await fetch("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: names }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      importsNote.textContent = data.detail || "Could not import those files.";
      return;
    }
    const count = (data.imported || []).length;
    importsSection.hidden = true;
    await loadLibrary();
    flash(
      count
        ? `Imported ${count} ${count === 1 ? "file" : "files"} from Downloads.`
        : "Those files were already in Linkgo.",
      false
    );
  } catch (err) {
    importsNote.textContent = "Could not reach the local server.";
  } finally {
    importButton.disabled = false;
    importButton.removeAttribute("aria-busy");
  }
});

$("open-folder").addEventListener("click", () => {
  fetch("/api/reveal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "" }),
  }).catch(() => flash("Could not reach the local server."));
});

function showStopped() {
  audioEl.pause();
  videoEl.pause();
  if (pollTimer) clearInterval(pollTimer);
  document.title = "Linkgo is stopped";
  document.body.innerHTML = `
    <main class="stopped">
      <h1>Linkgo is stopped</h1>
      <p>Double-click Linkgo.app to start it again.</p>
    </main>`;
}

$("quit").addEventListener("click", async () => {
  const sure = window.confirm("Stop the Linkgo server? Double-click Linkgo.app to start it again.");
  if (!sure) return;
  try {
    await fetch("/api/shutdown", { method: "POST" });
  } catch (err) {
    /* the process may exit before answering — that is the point */
  }
  showStopped();
});

$("video-close").addEventListener("click", () => {
  videoEl.pause();
  videoSurface.hidden = true;
});

window.addEventListener("focus", loadLibrary);

/* -------------------------------------------------------------------- boot */

async function boot() {
  try {
    const response = await fetch("/api/state");
    const info = await response.json();
    if (info.ui && info.ui !== UI_VERSION) {
      // This tab is running an older script than the server serves: start clean.
      location.reload();
      return;
    }
    if (!info.spotdl) flash("spotDL is not runnable from this environment; Spotify links will fail.");
  } catch (err) {
    /* library poll will surface problems */
  }
  await loadLibrary();
  await pollJobs();
  pollTimer = setInterval(pollJobs, 900);
}

boot();
