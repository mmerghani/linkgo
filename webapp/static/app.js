/* Linkgo — front-end logic: queue polling, library rendering, playback +
   a live level meter driven by the WebAudio analyser. */

const state = {
  mode: "audio",
  items: [],
  jobs: [],
  images: [],
  imageTotal: 0,
  playing: null,
  filter: "",
  sort: "added", // added | title | title-desc | artist | longest | shortest
  chips: { unknown: false, video: false, nocover: false },
  selected: new Set(),
  editing: null,
  shuffle: false,
  repeat: "off", // off | all | one
  history: [],
  shuffleBag: [],
  playlists: [],
  playSource: { type: "library" }, // library | playlist
  playNext: [],
  openPlaylist: null,
  channels: [],
  channelFilter: "",
  channelGroup: "",
  channelGroupsExpanded: false, // the long tail of groups, asked for by name
  channelLoading: false,
  channelLists: [],
  lockedChannels: [],
  pinSet: false,
  channelUrl: "",
  channelHealth: {}, // stream url -> "direct" | "proxy" | false, from the last check
  channelWhy: {}, // stream url -> why the last check got no answer ("host not found"…)
  channelHideDead: false,
  channelChecking: false,
  favorites: [], // your channels, in your order: {id, url, name, group, logo, h}
  channelFavOnly: false,
  favEditing: false,
  channelAllLists: false, // one search across every saved list
  channelFound: [], // matches from the lists that are not the loaded one
  channelFoundTotal: 0,
  channelIndex: null, // what the server read when the search was switched on
};

const $ = (id) => document.getElementById(id);
const form = $("add-form");
const links = $("links");
const goButton = $("go");
const queueList = $("queue");
const trackList = $("tracks");
const emptyNote = $("empty");
const filterInput = $("filter");
const sortInput = $("sort");
const undoButton = $("undo-edit");
const selectionBar = $("selection");
const selectionCount = $("selection-count");
const selectionAddButton = $("selection-add");
const selectionTrashButton = $("selection-trash");
const selectionClearButton = $("selection-clear");
const SORT_KEY = "linkgo.sort";
const SORT_ORDERS = ["added", "title", "title-desc", "artist", "longest", "shortest"];
try {
  const savedSort = localStorage.getItem(SORT_KEY);
  if (SORT_ORDERS.includes(savedSort)) state.sort = savedSort;
} catch (err) {
  /* storage can be off; the default order stands */
}
if (sortInput) sortInput.value = state.sort;
const chipButtons = Array.from(document.querySelectorAll("[data-chip]"));
const CHIP_TESTS = {
  unknown: (item) => !item.artist || item.artist.trim().toLowerCase() === "unknown artist",
  video: (item) => item.kind === "video",
  // "art" is artwork of the file's own; a video's generated frame does not count
  nocover: (item) => !item.art,
};
const UI_VERSION = (document.querySelector('meta[name="linkgo-ui"]') || {}).content || "";
let versionReload = false;
const lyricsSection = $("lyrics");
const lyricsLines = $("lyrics-lines");
const lyricsStatus = $("lyrics-status");
const lyricsTitle = $("lyrics-title");
const lyricsArtist = $("lyrics-artist");
const lyricsToggle = $("lyrics-toggle");
const lyricsClose = $("lyrics-close");
const lyricsRecheck = $("lyrics-recheck");
const lyricsEarlier = $("lyrics-earlier");
const lyricsLater = $("lyrics-later");
const lyricsOffsetValue = $("lyrics-offset");
const audioEl = $("audio");
const videoEl = $("video");
const videoSurface = $("video-surface");
const videoGrip = $("video-grip");
const videoPipButton = $("video-pip");

const playButton = $("play");
const playShape = $("play-shape");
const prevButton = $("prev");
const nextButton = $("next");
const shuffleButton = $("shuffle");
const repeatButton = $("repeat");
const queueToggle = $("queue-toggle");
const queueCount = $("queue-count");
const playNextSection = $("playnext");
const playNextList = $("playnext-list");
const playNextNote = $("playnext-note");
const playNextClear = $("playnext-clear");
const playlistsSection = $("playlists");
const playlistsList = $("playlists-list");
const playlistsNote = $("playlists-note");
const playlistForm = $("playlist-form");
const playlistName = $("playlist-name");
const playlistMenu = $("playlist-menu");
const playlistMenuTitle = $("playlist-menu-title");
const playlistMenuList = $("playlist-menu-list");
const playlistMenuForm = $("playlist-menu-form");
const playlistMenuName = $("playlist-menu-name");
const channelsSurface = $("channels-surface");
const channelsList = $("channels-list");
const channelsScope = $("channels-scope");
const channelsNote = $("channels-note");
const channelsForm = $("channels-form");
const channelsUrl = $("channels-url");
const channelsFilter = $("channels-filter");
const channelsGroups = $("channels-groups");
const channelsHeading = $("channels-heading");
const channelsSaved = $("channels-saved");
const channelsHeaders = $("channels-headers");
const headerBackdrop = $("ch-headers");
const headerForm = $("ch-headers-form");
const headerNote = $("ch-headers-note");
const headerText = $("ch-headers-input");
const headerSaved = $("ch-headers-saved");
const headerGo = $("ch-headers-go");
const headerRemove = $("ch-headers-remove");
const headerCancel = $("ch-headers-cancel");
const channelsFavs = $("channels-favs");
const pinBackdrop = $("ch-pin");
const pinForm = $("ch-pin-form");
const pinTitle = $("ch-pin-title");
const pinNote = $("ch-pin-note");
const pinInput = $("ch-pin-input");
const pinNew = $("ch-pin-new");
const pinForgot = $("ch-pin-forgot");
const pinGo = $("ch-pin-go");
const pinCancel = $("ch-pin-cancel");
const channelsPin = $("channels-pin");
const channelsPinForget = $("channels-pin-forget");
const channelsFavsUnlock = $("channels-favs-unlock");
const lockBackdrop = $("ch-locks");
const lockNote = $("ch-locks-note");
const lockBody = $("ch-locks-body");
const lockAll = $("ch-locks-all");
const lockClose = $("ch-locks-close");
const channelsFavList = $("channels-fav-list");
const channelsFavsEdit = $("channels-favs-edit");
const channelsFavsNote = $("channels-favs-note");
const channelsName = $("channels-name");
const channelsSave = $("channels-save");
const channelsCheck = $("channels-check");
const channelsHide = $("channels-hide");
const channelsHideWrap = $("channels-hide-wrap");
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
const NOTE_ICON = "M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z";
const TRASH_ICON =
  "M9 3h6l1 2h4v2H4V5h4l1-2zM6 9h12v10.5A1.5 1.5 0 0 1 16.5 21h-9A1.5 1.5 0 0 1 6 19.5V9z";
const M3U_ICON = "M12 3v10.2l3.6-3.6 1.4 1.4-6 6-6-6 1.4-1.4L10 13.2V3zM5 19h14v2H5z";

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
  const source =
    job.kind === "spotify" ? "Spotify" : job.kind === "gallery" ? "gallery-dl" : "yt-dlp";
  const parts = [source];
  if (job.mode === "video") parts.push("video");
  if (job.mode === "images") parts.push("images");
  if (job.status === "queued") parts.push("waiting for a free slot");
  if (job.status === "running") parts.push(`${job.progress || 0}%`);
  if (job.status === "done")
    parts.push(
      job.outputs.length
        ? "saved"
        : job.mode === "images"
          ? "already in your images folder"
          : "already in your library"
    );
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
    <div class="q-actions">
      <button class="q-action q-show" type="button" hidden>Show</button>
      <button class="q-action q-dismiss" type="button"></button>
    </div>
    <div class="q-bar"></div>`;
  return row;
}

function paintJob(row, job) {
  row.classList.toggle("is-error", job.status === "error");
  row.classList.toggle("is-done", job.status === "done");

  const title = row.querySelector(".q-title");
  const meta = row.querySelector(".q-meta");
  const bar = row.querySelector(".q-bar");
  const action = row.querySelector(".q-dismiss");
  const show = row.querySelector(".q-show");

  const label = jobLabel(job);
  if (title.textContent !== label) title.textContent = label;

  const retryHint = " Try the link again, or check that it is public.";
  const text =
    job.status === "error" ? `${job.error || "Download failed"}${retryHint}` : jobMeta(job);
  if (meta.textContent !== text) meta.textContent = text;
  meta.classList.toggle("is-error", job.status === "error");

  const fraction = job.status === "done" ? 1 : (job.progress || 0) / 100;
  bar.style.transform = `scaleX(${fraction})`;

  const finished = ["done", "error", "cancelled"].includes(job.status);
  action.textContent = finished ? "Dismiss" : "Cancel";
  action.dataset.action = finished ? "forget" : "cancel";
  show.hidden = !(job.kind === "gallery" && (job.outputs || []).length);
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
    paintWatchJob();
    if (finishedNow) {
      await loadLibrary();
      // Any finished job may have brought pictures, so the tab's count is
      // refreshed whether or not the Images tab is the one on screen.
      await loadImages();
    }
  } catch (err) {
    /* the server is briefly unreachable while restarting — just retry */
  }
}

/* -------------------------------------------------------------- the library */

function rowMarkup(item) {
  const playing = state.playing && state.playing.path === item.path;
  const editing = Boolean(state.editing && state.editing.path === item.path);
  const picked = state.selected.has(item.path);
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
    <li class="row${playing ? " is-playing" : ""}${editing ? " is-editing" : ""}${picked ? " is-selected" : ""}" data-path="${encodeURIComponent(item.path)}">
      <label class="row-check">
        <input type="checkbox"${picked ? " checked" : ""} aria-label="Select ${escapeHtml(item.title)}">
      </label>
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
        <button class="row-next" type="button" data-title="${escapeHtml(item.title)}" aria-label="Play ${escapeHtml(item.title)} next" title="Play next">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M5 5v14l8.5-7z" fill="currentColor"/>
            <rect x="16" y="5" width="3" height="14" rx="1" fill="currentColor"/>
          </svg>
        </button>
        <button class="row-add" type="button" data-title="${escapeHtml(item.title)}" aria-label="Add ${escapeHtml(item.title)} to a playlist" aria-haspopup="dialog" title="Add to playlist">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M12 5v14M5 12h14"/>
          </svg>
        </button>
        <button class="row-trash" type="button" aria-label="Move ${escapeHtml(item.title)} to the Trash" title="Move to Trash">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>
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

function byText(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function sortItems(items) {
  const ordered = items.slice();
  if (state.sort === "title") {
    ordered.sort((a, b) => byText(a.title, b.title) || byText(a.artist, b.artist));
  } else if (state.sort === "title-desc") {
    ordered.sort((a, b) => byText(b.title, a.title) || byText(a.artist, b.artist));
  } else if (state.sort === "artist") {
    ordered.sort(
      (a, b) =>
        byText(a.artist || "Unknown artist", b.artist || "Unknown artist") ||
        byText(a.title, b.title)
    );
  } else if (state.sort === "longest") {
    ordered.sort((a, b) => (b.duration || 0) - (a.duration || 0) || byText(a.title, b.title));
  } else if (state.sort === "shortest") {
    ordered.sort((a, b) => (a.duration || 0) - (b.duration || 0) || byText(a.title, b.title));
  } else {
    ordered.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  }
  return ordered;
}

function visibleItems() {
  const term = state.filter.trim().toLowerCase();
  const activeChips = Object.keys(CHIP_TESTS).filter((name) => state.chips[name]);
  const matches = state.items.filter((item) => {
    if (activeChips.some((name) => !CHIP_TESTS[name](item))) return false;
    if (!term) return true;
    return `${item.title} ${item.artist} ${item.album} ${item.name}`
      .toLowerCase()
      .includes(term);
  });
  return sortItems(matches);
}

function paintSelectionBar() {
  const count = state.selected.size;
  selectionBar.hidden = count === 0;
  selectionCount.textContent = `${count} selected`;
}

function clearSelection() {
  state.selected.clear();
  paintSelectionBar();
  renderLibrary();
}

/* the row that was sounding goes quiet when it leaves the library */
function stopPlaybackIfPlaying(paths) {
  if (!state.playing || !paths.has(state.playing.path)) return;
  audioEl.pause();
  videoEl.pause();
  audioEl.removeAttribute("src");
  videoEl.removeAttribute("src");
  videoSurface.hidden = true;
  document.body.classList.remove("video-open");
  state.playing = null;
  nowTitle.textContent = "Nothing playing";
  nowMeta.textContent = "Pick something from the library";
  paintRowPlayState();
}

function paintChips() {
  chipButtons.forEach((button) => {
    const name = button.dataset.chip;
    const test = CHIP_TESTS[name];
    const badge = button.querySelector("[data-chip-count]");
    if (badge) badge.textContent = String(test ? state.items.filter(test).length : 0);
    button.setAttribute("aria-pressed", state.chips[name] ? "true" : "false");
  });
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
    const term = state.filter.trim();
    const chipsOn = Object.keys(CHIP_TESTS).some((name) => state.chips[name]);
    emptyNote.hidden = false;
    if (term) {
      emptyNote.textContent = `No files match “${term}”${chipsOn ? " with those quick filters on" : ""}.`;
    } else {
      emptyNote.textContent = "No files match those quick filters.";
    }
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
        seekMedia(media, at);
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
    paintChips();
    // a selected file that left the library must not stay selected
    const present = new Set(data.items.map((item) => item.path));
    let dropped = false;
    state.selected.forEach((path) => {
      if (!present.has(path)) {
        state.selected.delete(path);
        dropped = true;
      }
    });
    if (dropped) paintSelectionBar();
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

/* Web Audio is a trap for background playback: iOS mutes anything routed through
   an AudioContext as soon as the app leaves the foreground (WebKit bug 231105),
   and createMediaElementSource() can never be taken back off that graph. The
   level meter therefore stays desktop-only. On a phone the element keeps the
   plain media pipeline — the one iOS lets keep playing with the screen locked. */
const meterSupported =
  !/iPhone|iPad|iPod/.test(navigator.userAgent) &&
  !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function hookAnalyser(element) {
  if (!meterSupported) return;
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

/* Watch has a player of its own. While that one is sounding, the transport and
   the lock screen follow it, so every action below keeps working unchanged. */
const watchState = {
  active: false,
  mode: "video",
  autoplay: true,
  loading: false,
  item: null,
  related: [],
  // The one download started from Watch, so its progress can be shown here and
  // the same video cannot be queued twice by a second press.
  jobId: null,
  jobVideoId: null,
  // A long mix in Safari can start from small pieces; this is the length the
  // row already knew when the play began, so the choice happens inside the tap.
  sourceDuration: null,
  started: false,
  fastBlocked: false,
  fastPending: false,
  fastId: null,
  fastFallback: false,
};

function currentMedia() {
  if (watchState.active) return watchPlayer();
  if (!state.playing) return null;
  return state.playing.kind === "video" ? videoEl : audioEl;
}

/* ------------------------------------------------- lock-screen session */

/* Safari 16.4+ asks the page what its audio is for. "playback" is the session
   that survives a locked screen and shows up in Control Center. */
try {
  if (navigator.audioSession) navigator.audioSession.type = "playback";
} catch (err) {
  /* no audioSession here; the media element's own session still applies */
}

const SESSION_ART = "/static/brand/icon-512.png";

function paintMediaSession(item) {
  if (!("mediaSession" in navigator)) return;
  try {
    if (!item) {
      navigator.mediaSession.metadata = null;
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.title || item.name || "Linkgo",
      artist: item.artist || (item.kind === "video" ? "Video" : ""),
      album: item.album || "",
      artwork: [
        { src: SESSION_ART, sizes: "192x192", type: "image/png" },
        { src: SESSION_ART, sizes: "512x512", type: "image/png" },
      ],
    });
  } catch (err) {
    /* an older browser without MediaMetadata keeps its default panel */
  }
}

function paintSessionState() {
  if (!("mediaSession" in navigator)) return;
  const media = currentMedia();
  try {
    navigator.mediaSession.playbackState = media && !media.paused ? "playing" : "paused";
  } catch (err) {
    /* ignore */
  }
}

function nudgeMedia(delta) {
  const media = currentMedia();
  if (!media || !Number.isFinite(media.duration)) return;
  seekMedia(media, Math.min(Math.max(media.currentTime + delta, 0), media.duration));
}

if ("mediaSession" in navigator) {
  const offerAction = (action, run) => {
    try {
      navigator.mediaSession.setActionHandler(action, run);
    } catch (err) {
      /* this browser does not offer that action */
    }
  };
  offerAction("play", () => {
    const media = currentMedia();
    if (media) media.play().catch(() => {});
  });
  offerAction("pause", () => {
    const media = currentMedia();
    if (media) media.pause();
  });
  offerAction("previoustrack", () => {
    if (watchState.active) return;
    if (state.playing && state.playing.streaming) stepChannel(-1);
    else previousTrack();
  });
  offerAction("nexttrack", () => {
    if (watchState.active) {
      watchAdvance(false);
      return;
    }
    if (state.playing && state.playing.streaming) stepChannel(1);
    else nextTrack();
  });
  offerAction("seekto", (details) => {
    const media = currentMedia();
    if (!media || !details || typeof details.seekTime !== "number") return;
    seekMedia(media, details.seekTime);
  });
  offerAction("seekbackward", (details) => nudgeMedia(-((details && details.seekOffset) || 10)));
  offerAction("seekforward", (details) => nudgeMedia((details && details.seekOffset) || 10));
}

/* -------------------------------------------------------------------- watch */
/* YouTube in the page, without downloading: the server resolves the stream and
   relays the bytes, so this is an ordinary media element — the lock screen, the
   suggested list and the audio-only mode all follow from that. */

const wForm = $("w-form");
const wQuery = $("w-query");
const wStatus = $("w-status");
const wWatch = $("w-watch");
const wResults = $("w-results");
const wNextList = $("w-next");
const wTitle = $("w-title");
const wMeta = $("w-meta");
const wDesc = $("w-desc");
const wVideo = $("w-player");
const wAudio = $("w-audio");
const wDownload = $("w-download");
const wCopy = $("w-copy");
const wChannel = $("w-channel");
const wChannelSubs = $("w-subs");
const wAvatar = $("w-avatar");
const wNextNow = $("w-next-now");
const wShare = $("w-share");
const wOpen = $("w-open");
const wAutoplay = $("w-autoplay");
const wAutoplayText = $("w-autoplay-text");
const wBigPlay = $("w-bigplay");
const wTempOpen = $("w-temp-open");
const wTempCount = $("w-temp-count");
const wTempPanel = $("w-temp-panel");
const wTempClose = $("w-temp-close");
const wTempNote = $("w-temp-note");
const wTempList = $("w-temp-list");
const wTempClear = $("w-temp-clear");
const WATCH_AUTOPLAY_KEY = "linkgo.watch.autoplay";
// What the tab shows when it opens again, so a reload comes back to the last
// search instead of an empty page.
const WATCH_LAST_KEY = "linkgo.watch.last";
const WATCH_RECENT_KEY = "linkgo.watch.recent";

function readWatchAutoplay() {
  try {
    return localStorage.getItem(WATCH_AUTOPLAY_KEY) !== "off";
  } catch (err) {
    return true; // storage can be off; the next video still follows this one
  }
}

function paintWatchAutoplay() {
  const on = Boolean(watchState.autoplay);
  wAutoplay.setAttribute("aria-pressed", String(on));
  wAutoplay.title = on ? "Autoplay on" : "Autoplay off";
  wAutoplayText.textContent = on ? "Autoplay on" : "Autoplay off";
}

function setWatchAutoplay(on) {
  watchState.autoplay = Boolean(on);
  try {
    localStorage.setItem(WATCH_AUTOPLAY_KEY, watchState.autoplay ? "on" : "off");
  } catch (err) {
    /* storage can be off, and the choice still holds for this visit */
  }
  paintWatchAutoplay();
  watchSay(
    watchState.autoplay
      ? "The next video starts by itself."
      : "The next video waits for you."
  );
}

watchState.autoplay = readWatchAutoplay();
paintWatchAutoplay();

let wLastTime = 0;
let wWrapToken = 0;
let wWrapHandled = -1;
let wOpenToken = 0;

function watchPlayer() {
  return watchState.mode === "audio" ? wAudio : wVideo;
}

/* The Watch tab is the player's room. A video that finishes loading after the
   tab was left must not start its sound on Paste a Link or anywhere else. */
function watchIsOpen() {
  return document.body.classList.contains("watch-mode");
}

function pauseWatch() {
  wVideo.pause();
  wAudio.pause();
}

/* Let go of the stream. A video that cannot be played must not stay the one the
   transport and the lock screen point at, and its late error must not shout over
   the reason it was refused. */
function clearWatchStream() {
  [wVideo, wAudio].forEach((element) => {
    element.pause();
    element.removeAttribute("src");
    element.load();
  });
  wWrapToken += 1;
  watchState.active = false;
  paintSessionState();
}

function watchSay(text, isError = false) {
  wStatus.textContent = text;
  wStatus.classList.toggle("is-error", Boolean(isError));
}

function watchDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return "";
  const pad = (value) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

/* One number, made short: 999999 must read 1M, never 1000K. */
function watchCount(value) {
  const n = Number(value) || 0;
  if (!n) return "";
  if (n >= 999.5e6) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 999500) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) {
    const k = n / 1e3;
    return `${k >= 9.95 ? Math.round(k) : k.toFixed(1)}K`;
  }
  return `${n}`;
}

function watchFollowers(count) {
  const text = watchCount(count);
  if (!text) return "";
  const one = Number(count) === 1;
  return `${text} ${one ? "subscriber" : "subscribers"}`;
}

function watchViews(count) {
  const text = watchCount(count);
  return text ? `${text} views` : "";
}

function watchRow(item, onPick) {
  const row = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "w-row";

  const thumb = document.createElement("img");
  thumb.className = "w-thumb";
  thumb.loading = "lazy";
  thumb.alt = "";
  thumb.width = 168;
  thumb.height = 95;
  thumb.src = `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`;

  const body = document.createElement("span");
  body.className = "w-row-body";
  const title = document.createElement("span");
  title.className = "w-row-title";
  title.textContent = item.title || "Untitled";
  const meta = document.createElement("span");
  meta.className = "w-row-meta";
  meta.textContent = [item.channel, watchViews(item.views), watchDuration(item.duration)]
    .filter(Boolean)
    .join(" · ");
  body.append(title, meta);
  button.append(thumb, body);
  button.addEventListener("click", () => onPick(item));
  row.append(button);
  return row;
}

/* Watch used to open empty after a reload, and then a song had to be typed in
   again. The last search now stays on this device: the words in the box and the
   rows that answered them. A video opened from a pasted link leaves one row of
   its own, for when there is no search to bring back. */
function readWatchSaved(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value && typeof value === "object" ? value : null;
  } catch (err) {
    return null; // storage can be off, and the tab simply starts empty
  }
}

function writeWatchSaved(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    /* storage can be off, and the tab simply starts empty */
  }
}

/* A saved row is read back from storage, so nothing in it is trusted: only a
   real id and plain text get through. */
function watchSavedItem(value) {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id || "");
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  return {
    id,
    title: String(value.title || ""),
    channel: String(value.channel || ""),
    duration: value.duration == null ? null : Number(value.duration),
    views: value.views == null ? null : Number(value.views),
  };
}

function rememberWatchSearch(query, items) {
  writeWatchSaved(WATCH_LAST_KEY, {
    q: String(query || ""),
    items: items.map(watchSavedItem).filter(Boolean).slice(0, 18),
  });
}

function rememberWatchVideo(item) {
  writeWatchSaved(WATCH_RECENT_KEY, watchSavedItem(item));
}

function paintWatchLast() {
  const last = readWatchSaved(WATCH_LAST_KEY);
  const items = Array.isArray(last && last.items)
    ? last.items.map(watchSavedItem).filter(Boolean)
    : [];
  if (items.length) {
    const query = String((last && last.q) || "").trim();
    wQuery.value = query;
    wResults.innerHTML = "";
    wResults.hidden = false;
    wWatch.hidden = true;
    items.forEach((item) => wResults.append(watchRow(item, (pick) => watchOpen(pick.id, pick.duration))));
    watchSay(query ? `Your last search: ${query}` : "Your last search.");
    return;
  }
  const recent = watchSavedItem(readWatchSaved(WATCH_RECENT_KEY));
  if (!recent) return;
  wResults.innerHTML = "";
  wResults.hidden = false;
  wResults.append(watchRow(recent, () => watchOpen(recent.id, recent.duration)));
  watchSay("Your last video. Press it to play again.");
}

/* The pictures Linkgo makes are temporary: they are safe to delete, and the
   next play makes them again. This panel shows them and clears them now. */
let wTempNames = [];
let wTempItems = [];

function watchFileSize(size) {
  const n = Number(size) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

function watchFileAge(at) {
  const seconds = Math.max(0, Date.now() / 1000 - (Number(at) || 0));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function watchTempRow(item) {
  const row = document.createElement("li");
  row.className = "w-temp-row";
  const id = String(item.id || "");
  if (/^[A-Za-z0-9_-]{11}$/.test(id)) {
    const thumb = document.createElement("img");
    thumb.className = "w-temp-thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.width = 168;
    thumb.height = 95;
    thumb.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    row.append(thumb);
  } else {
    const blank = document.createElement("span");
    blank.className = "w-temp-thumb";
    row.append(blank);
  }
  const body = document.createElement("span");
  body.className = "w-temp-body";
  const title = document.createElement("span");
  title.className = "w-temp-title";
  title.textContent = item.title || "YouTube video";
  const meta = document.createElement("span");
  meta.className = "w-temp-meta";
  meta.textContent = [
    item.height ? `${item.height}p` : "",
    watchFileSize(item.size),
    watchFileAge(item.at),
  ]
    .filter(Boolean)
    .join(" · ");
  body.append(title, meta);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "w-temp-del";
  remove.textContent = "Delete";
  remove.setAttribute("aria-label", `Delete ${item.title || "this file"}`);
  remove.addEventListener("click", () => {
    if (watchTempPlaying(item) && !window.confirm("This picture is playing now. Delete it anyway?")) return;
    deleteWatchTemp([String(item.name || "")], remove);
  });
  row.append(body, remove);
  return row;
}

function watchTempPlaying(item) {
  return Boolean(watchState.item && watchState.item.id && item.id === watchState.item.id);
}

function paintWatchTemp(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  wTempItems = items;
  wTempNames = items.map((item) => String(item.name || "")).filter(Boolean);
  wTempCount.textContent = String(items.length);
  wTempOpen.title = items.length
    ? `${items.length} temporary ${items.length === 1 ? "file" : "files"} · ${watchFileSize(data.total)}`
    : "No temporary files";
  wTempList.innerHTML = "";
  if (!items.length) {
    wTempNote.textContent =
      "No temporary files. Linkgo clears this folder by itself: nothing older than six hours stays.";
    wTempClear.hidden = true;
    return;
  }
  wTempNote.textContent =
    `${items.length} ${items.length === 1 ? "file" : "files"} · ${watchFileSize(data.total)}, ` +
    "in /tmp/linkgo-watch. Linkgo clears the folder by itself: nothing older than six hours stays, " +
    "and only the newest twelve are kept. You can delete them now.";
  items.forEach((item) => wTempList.append(watchTempRow(item)));
  wTempClear.hidden = false;
  wTempClear.textContent = `Delete all (${items.length})`;
}

async function loadWatchTemp(quiet = false) {
  try {
    const response = await fetch("/api/watch/temp");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "The folder could not be read.");
    paintWatchTemp(data);
  } catch (error) {
    const message = error.message || "The folder could not be read.";
    wTempNote.textContent = message;
    if (!quiet) watchSay(message, true);
  }
}

async function deleteWatchTemp(names, button) {
  const list = names.filter(Boolean);
  if (!list.length) return;
  if (button) button.disabled = true;
  try {
    const response = await fetch("/api/watch/temp/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: list }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "The file could not be deleted.");
    const removed = (data.removed || []).length;
    await loadWatchTemp(true);
    if (!removed) watchSay("That file was already gone.");
    else watchSay(removed === 1 ? "Temporary file deleted." : `${removed} temporary files deleted.`);
  } catch (error) {
    watchSay(error.message || "The file could not be deleted.", true);
  } finally {
    if (button) button.disabled = false;
  }
}

function openWatchTemp() {
  wTempPanel.hidden = false;
  wTempOpen.setAttribute("aria-expanded", "true");
  loadWatchTemp();
}

function closeWatchTemp() {
  wTempPanel.hidden = true;
  wTempOpen.setAttribute("aria-expanded", "false");
}

wTempOpen.addEventListener("click", () => {
  if (wTempPanel.hidden) openWatchTemp();
  else closeWatchTemp();
});
wTempClose.addEventListener("click", closeWatchTemp);
wTempClear.addEventListener("click", () => {
  if (!wTempNames.length) return;
  const count = wTempNames.length;
  const playing = wTempItems.some(watchTempPlaying);
  const extra = playing ? " The picture that is playing is in this list." : "";
  if (!window.confirm(`Delete ${count} temporary ${count === 1 ? "file" : "files"}?${extra}`)) return;
  deleteWatchTemp(wTempNames.slice(), wTempClear);
});

function watchSearch(query) {
  const text = (query || "").trim();
  if (!text) return;
  if (/(?:youtu\.be\/|youtube\.com\/)/i.test(text)) {
    watchOpen(text);
    return;
  }
  pauseWatch();
  watchState.active = false;
  watchState.item = null;
  wDownload.hidden = true;
  wWatch.hidden = true;
  wResults.hidden = false;
  wResults.innerHTML = "";
  watchSay("Searching…");
  fetch(`/api/watch/search?q=${encodeURIComponent(text)}`)
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Search failed.");
      return data;
    })
    .then((data) => {
      const items = data.items || [];
      if (!items.length) {
        watchSay("Nothing came back for that search.");
        return;
      }
      rememberWatchSearch(text, items);
      watchSay(`${items.length} videos`);
      items.forEach((item) => wResults.append(watchRow(item, (pick) => watchOpen(pick.id, pick.duration))));
    })
    .catch((error) => watchSay(error.message || "Search failed.", true));
}

async function watchOpen(id, duration = null) {
  const token = ++wOpenToken;
  const seconds = Number(duration);
  watchState.sourceDuration = Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  watchState.started = false;
  watchState.fastBlocked = false;
  watchState.fastPending = false;
  watchState.fastId = null;
  watchState.fastFallback = false;
  watchState.loading = true;
  pauseWatch();
  wDownload.hidden = true;
  wWatch.hidden = false;
  wResults.hidden = true;
  if (wWatch.getBoundingClientRect().top < 0) {
    wWatch.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  wNextList.innerHTML = "";
  wTitle.textContent = "Loading…";
  wMeta.textContent = "";
  wDesc.textContent = "";
  watchSay("Getting the stream from YouTube…");
  audioEl.pause();
  videoEl.pause();
  // The tap that chose this video starts the bytes at once: a phone blocks a
  // play() that waits for the metadata below. A pasted link waits for the id the
  // server makes of it, so the player is never pointed at the raw address.
  if (/^[A-Za-z0-9_-]{11}$/.test(id)) openWatchStream(id);
  try {
    const response = await fetch(`/api/watch/item?id=${encodeURIComponent(id)}`);
    const data = await response.json().catch(() => ({}));
    if (token !== wOpenToken) return;
    if (!response.ok) throw new Error(data.detail || "That video could not be opened.");
    watchState.item = data;
    // A pasted link starts only after this answer, so its length can still pick
    // the fast path. A row already started the bytes; leave its choice alone.
    if (!watchState.started && !watchState.sourceDuration && Number(data.duration) > 0) {
      watchState.sourceDuration = Number(data.duration);
    }
    // A live stream cannot play here, so it must not be the video the tab
    // brings back on the next visit.
    if (data.video) rememberWatchVideo(data);
    wOpen.href = `https://www.youtube.com/watch?v=${encodeURIComponent(data.id || id)}`;
    wChannel.textContent = data.channel || "YouTube";
    wChannel.href =
      data.channel_url || `https://www.youtube.com/watch?v=${encodeURIComponent(data.id || id)}`;
    wChannelSubs.textContent = watchFollowers(data.followers);
    wAvatar.textContent = (data.channel || "Y").trim().charAt(0).toUpperCase() || "Y";
    watchState.jobId = null;
    watchState.jobVideoId = null;
    wDownload.textContent = "Download";
    wDownload.disabled = false;
    wDownload.hidden = !data.video;
    wTitle.textContent = data.title || "YouTube";
    let when = null;
    if (data.date && data.date.length === 8) {
      when = new Date(`${data.date.slice(0, 4)}-${data.date.slice(4, 6)}-${data.date.slice(6, 8)}`);
      if (Number.isNaN(when.getTime())) when = null;
    }
    // The channel has its own row now, so this line carries only the facts
    // that belong to the video, the way YouTube splits them.
    wMeta.textContent = [
      watchViews(data.views),
      when ? when.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    wDesc.textContent = data.description || "";
    renderWatchNext(data.related || []);
    paintWatchSession(data);
    watchSay("");
    playWatch();
    // Say it on the line the page already uses for answers.
    if (!watchState.related.length && watchState.active) {
      watchSay("No suggestions for this video.");
    }
  } catch (error) {
    if (token === wOpenToken) {
      // The old picture must not speak over YouTube's own reason.
      watchState.active = false;
      wVideo.pause();
      wVideo.removeAttribute("src");
      wVideo.load();
      wAudio.pause();
      wAudio.removeAttribute("src");
      wAudio.load();
      watchSay(error.message || "That video could not be opened.", true);
    }
  } finally {
    if (token === wOpenToken) watchState.loading = false;
  }
}

const WATCH_LONG_MIX = 30 * 60;
// Safari only, as the trial asks: Chromium here also answers "maybe" to HLS,
// but it picks the smallest picture and is not the path this release tests.
const WATCH_SAFARI =
  /Safari\//.test(navigator.userAgent) &&
  !/Chrome|Chromium|CriOS|Edg|OPR|FxiOS|Android/i.test(navigator.userAgent);
const WATCH_HLS_OK = (() => {
  if (!WATCH_SAFARI) return false;
  try {
    return wVideo.canPlayType("application/vnd.apple.mpegurl") !== "";
  } catch (err) {
    return false;
  }
})();

function watchSource(id) {
  if (watchState.mode === "audio") {
    return `/api/watch/stream?id=${encodeURIComponent(id)}&kind=audio`;
  }
  // Only a long mix, only where the browser can play the list, and only until
  // that list has failed once for this video.
  if (
    WATCH_HLS_OK &&
    !watchState.fastBlocked &&
    Number(watchState.sourceDuration) > WATCH_LONG_MIX
  ) {
    return `/api/watch/live?id=${encodeURIComponent(id)}`;
  }
  return `/api/watch/file?id=${encodeURIComponent(id)}`;
}

/* A phone refuses a play() that comes after a network wait. When that happens
   the page shows one big button instead of saying nothing. */
function showWatchPlay(on) {
  // Never over an empty stage: a refused video keeps the reason in the status line.
  wBigPlay.hidden = !(on && watchPlayer().getAttribute("src"));
}

/* Aim the player at one video. Answers the element and whether the source is
   new, so the caller can tell a fresh start from the same stream again. */
function pointWatchAt(id) {
  const audioOnly = watchState.mode === "audio";
  const element = watchPlayer();
  const source = watchSource(id);
  const other = audioOnly ? wVideo : wAudio;
  if (element.getAttribute("src") === source) {
    other.pause();
    return { element, restarted: false };
  }
  watchState.fastPending = false;
  watchState.fastId = null;
  watchState.fastFallback = false;
  other.pause();
  other.removeAttribute("src");
  other.load();
  wVideo.hidden = audioOnly;
  wAudio.hidden = !audioOnly;
  element.src = source;
  wLastTime = 0;
  wWrapHandled = -1;
  wWrapToken += 1;
  return { element, restarted: true };
}

/* Start a stream now, inside the tap that chose it, before any await. */
function openWatchStream(id) {
  const { element } = pointWatchAt(id);
  watchState.started = true;
  watchState.active = true;
  const fast = (element.getAttribute("src") || "").includes("/api/watch/live");
  watchState.fastPending = fast;
  watchState.fastId = fast ? id : null;
  element.play().then(() => showWatchPlay(false)).catch(() => showWatchPlay(true));
  paintSessionState();
}

/* A fast list that the browser cannot play is a real error. Fall back once,
   before the picture starts; a stream that already played is left alone. */
wVideo.addEventListener("loadedmetadata", () => {
  watchState.fastPending = false;
});

wVideo.addEventListener("error", () => {
  if (!watchState.fastPending || !watchState.fastId) return;
  if (!watchState.active || watchState.mode !== "video") return;
  const id = watchState.fastId;
  watchState.fastPending = false;
  watchState.fastId = null;
  watchState.fastBlocked = true;
  watchState.fastFallback = true;
  wVideo.src = `/api/watch/file?id=${encodeURIComponent(id)}`;
  wVideo.load();
  wVideo.play().catch(() => showWatchPlay(true));
  watchSay("Fast start did not work. Preparing the picture — a few seconds.", true);
  // This same error event must not also say that the picture failed.
  setTimeout(() => {
    watchState.fastFallback = false;
  }, 0);
});

function playWatch() {
  const item = watchState.item;
  if (!item) return;
  const audioOnly = watchState.mode === "audio";
  if (audioOnly ? !item.audio : !item.video) {
    clearWatchStream();
    showWatchPlay(false);
    watchSay(
      item.live
        ? "A live stream cannot be played or kept here."
        : "That video has no stream Linkgo can play.",
      true
    );
    return;
  }
  audioEl.pause();
  videoEl.pause();
  const { element, restarted } = pointWatchAt(item.id);
  // The answer can arrive after the tab was left. Prepare the picture, but keep
  // it quiet: the tab that is open now is not the player, and the video waits
  // for the next press of Play after you come back to Watch.
  if (!watchIsOpen()) {
    watchState.active = false;
    paintSessionState();
    return;
  }
  const fast = !audioOnly && (element.getAttribute("src") || "").includes("/api/watch/live");
  if (fast && element.readyState === 0) {
    // A pasted link starts here, after its answer; arm the same fallback.
    watchState.fastPending = true;
    watchState.fastId = item.id;
  }
  if (!audioOnly && (restarted || element.readyState < 2)) {
    watchSay(fast ? "Starting the picture…" : "Preparing the picture — a few seconds the first time.");
  }
  watchState.active = true;
  if (restarted || element.paused) {
    element.play().then(() => showWatchPlay(false)).catch(() => showWatchPlay(true));
  }
  paintSessionState();
}

function setWatchMode(mode) {
  const next = mode === "audio" ? "audio" : "video";
  if (next === watchState.mode) return;
  const was = watchPlayer();
  const at = Number.isFinite(was.currentTime) ? was.currentTime : 0;
  const wasPlaying = watchState.active && !was.paused;
  watchState.mode = next;
  document.querySelectorAll("[data-w-mode]").forEach((button) => {
    const on = button.dataset.wMode === next;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", String(on));
  });
  if (!watchState.item || !watchState.active) return;
  replayWatch(at, wasPlaying);
}

/* Start the stream again and put the clock back where it was — used when the
   mode changes under a playing video. */
function replayWatch(at, wasPlaying) {
  playWatch();
  const element = watchPlayer();
  if (at > 0.5) {
    const restore = () => {
      try {
        element.currentTime = at;
      } catch (err) {
        /* the new stream is not seekable yet */
      }
    };
    if (element.readyState >= 1) restore();
    else element.addEventListener("loadedmetadata", restore, { once: true });
  }
  if (!wasPlaying) element.pause();
}

function renderWatchNext(items) {
  watchState.related = items.slice();
  wNextList.innerHTML = "";
  items.forEach((item) => wNextList.append(watchRow(item, (pick) => watchOpen(pick.id, pick.duration))));
  // YouTube names what follows at the top of the list; so does this.
  wNextNow.hidden = !items.length;
  wNextNow.textContent = items.length ? `Next: ${items[0].title || "the next video"}` : "";
}

/* Move to the first suggested video. `automatic` is true when the last one
   ended, and then the Autoplay switch decides. */
function watchAdvance(automatic) {
  if (!watchState.item) return;
  // A video is already on its way: the lock screen can repeat a press, and the
  // second one must not start a second fetch for the same list.
  if (watchState.loading) return;
  const queue = watchState.related || [];
  if (!queue.length) {
    if (automatic) watchSay("That was the last one.");
    return;
  }
  if (automatic && !watchState.autoplay) {
    watchSay("Autoplay is off, so the next one waits.");
    return;
  }
  watchOpen(queue[0].id, queue[0].duration);
}


function paintWatchSession(item) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.title || "YouTube",
      artist: item.channel || "",
      album: "YouTube",
      artwork: [
        {
          src: `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
          sizes: "480x360",
          type: "image/jpeg",
        },
      ],
    });
  } catch (err) {
    /* an older browser keeps its own panel */
  }
}

/* Keeps the video in a format Safari can play, through the same job queue as Paste a Link. */
function paintWatchJob() {
  if (!watchState.jobId) return;
  const job = (state.jobs || []).find((entry) => entry.id === watchState.jobId);
  if (!job) return;
  if (job.status === "queued") {
    watchSay("Waiting for a free slot…");
  } else if (job.status === "running") {
    watchSay(`Downloading… ${Math.round(job.progress || 0)}%`);
  } else if (job.status === "done") {
    const name = (job.outputs || [])[0] || "";
    const file = String(name).split("/").pop();
    watchSay(file ? `Saved ${file} to your Music folder.` : "Saved to your Music folder.");
    wDownload.textContent = "Added";
    wDownload.disabled = true;
  } else if (job.status === "error") {
    watchSay(job.error || "The download failed.", true);
    wDownload.textContent = "Download";
    wDownload.disabled = false;
    watchState.jobId = null;
  } else if (job.status === "cancelled") {
    watchSay("Download cancelled.");
    wDownload.textContent = "Download";
    wDownload.disabled = false;
    watchState.jobId = null;
  }
}

async function watchDownload() {
  const item = watchState.item;
  if (!item) return;
  if (watchState.jobVideoId === item.id) return; // this one is already on its way
  watchState.jobVideoId = item.id;
  wDownload.disabled = true;
  wDownload.textContent = "Downloading…";
  watchSay("Adding it to the downloads…");
  try {
    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        urls: [`https://www.youtube.com/watch?v=${item.id}`],
        mode: "video",
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "That video could not be queued.");
    const job = (data.jobs || [])[0];
    watchState.jobId = job ? job.id : null;
    watchSay("Waiting for a free slot…");
    pollJobs();
  } catch (error) {
    watchSay(error.message || "That video could not be queued.", true);
    wDownload.textContent = "Download";
    wDownload.disabled = false;
    watchState.jobVideoId = null;
  }
}

function watchLink(item) {
  return item && item.id ? `https://youtu.be/${item.id}` : "";
}

/* The modern clipboard first, the old selection trick second: a page that is
   not in front, or an older Safari, still gets the link copied. */
async function writeClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    /* the page may not be in front; try the old way */
  }
  try {
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.top = "0";
    box.style.opacity = "0";
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    box.remove();
    return copied;
  } catch (err) {
    return false;
  }
}

async function copyWatchLink() {
  const item = watchState.item;
  if (!item) return;
  const link = watchLink(item);
  if (await writeClipboard(link)) {
    watchSay("Link copied.");
    return;
  }
  watchSay(`Copy this link: ${link}`);
}

async function shareWatch() {
  const item = watchState.item;
  if (!item) return;
  const link = watchLink(item);
  if (!navigator.share) {
    copyWatchLink();
    return;
  }
  try {
    await navigator.share({ title: item.title || "YouTube", text: item.title || "", url: link });
    watchSay("");
  } catch (err) {
    if (err && err.name === "AbortError") return; // the sheet was dismissed
    copyWatchLink();
  }
}

wDownload.addEventListener("click", watchDownload);
wCopy.addEventListener("click", copyWatchLink);
wShare.addEventListener("click", shareWatch);
wAutoplay.addEventListener("click", () => setWatchAutoplay(!watchState.autoplay));
wBigPlay.addEventListener("click", () => {
  const element = watchPlayer();
  showWatchPlay(false);
  element.play().catch(() => {
    element.load();
    element.play().catch(() => {
      showWatchPlay(true);
      watchSay("This browser will not start the sound. Try Audio only.", true);
    });
  });
});

wForm.addEventListener("submit", (event) => {
  event.preventDefault();
  watchSearch(wQuery.value);
});

document.querySelectorAll("[data-w-mode]").forEach((button) => {
  button.addEventListener("click", () => setWatchMode(button.dataset.wMode));
});

wVideo.addEventListener("ended", () => {
  // With the page away the Mac must not merge the next picture. The sound of the
  // next video needs no merge, so Audio only keeps moving while the phone sleeps.
  if (!watchState.item) return;
  if (document.hidden && watchState.mode === "video") return;
  watchAdvance(true);
});

wVideo.addEventListener("loadeddata", () => {
  // Only the preparation line: a download's own message must stay put.
  if (watchState.active && wStatus.textContent.startsWith("Preparing")) watchSay("");
});

wVideo.addEventListener("error", () => {
  if (!watchState.active || watchState.loading || watchState.fastFallback) return;
  watchSay("That picture could not be played.", true);
});

/* Coming back to the tab and pressing play on the element itself must hand the
   transport and the lock screen back to the watch player, not leave them stale. */
wVideo.addEventListener("play", () => {
  showWatchPlay(false);
  watchState.active = true;
  if (!wAudio.paused) wAudio.pause();
  paintSessionState();
});

wAudio.addEventListener("play", () => {
  showWatchPlay(false);
  watchState.active = true;
  if (!wVideo.paused) wVideo.pause();
  paintSessionState();
});

// The browser's own pause must reach the lock screen too: the transport under
// the picture is gone, so its pause button is the one people press.
[wVideo, wAudio].forEach((element) => element.addEventListener("pause", paintSessionState));

/* The same trick the library player uses: the sound loops, so iOS never closes
   the audio session, and the jump back to 0:00 is the end of the video. */
wAudio.loop = true;
wAudio.addEventListener("timeupdate", () => {
  const span = wAudio.duration || 0;
  if (span > 1 && !wAudio.paused && wLastTime > span - 1.2 && wAudio.currentTime < 1.2) {
    if (wWrapHandled !== wWrapToken) {
      wWrapHandled = wWrapToken;
      watchAdvance(true);
    }
    return;
  }
  wLastTime = wAudio.currentTime;
});
wAudio.addEventListener("loadedmetadata", () => {
  wLastTime = 0;
});

// The tab opens on the last search, or on the last video when there is none.
paintWatchLast();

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
  stopStream();
  pauseWatch();
  watchState.active = false;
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
  document.body.classList.toggle("video-open", item.kind === "video");
  state.playing = item;
  loadLyrics(item);

  nowTitle.textContent = item.title;
  nowMeta.textContent = [item.artist, item.album].filter(Boolean).join(" — ") || item.name;
  paintMediaSession(item);
  playButton.disabled = false;
  prevButton.disabled = false;
  nextButton.disabled = false;
  prevButton.setAttribute("aria-label", "Previous track");
  prevButton.title = "Previous track";
  nextButton.setAttribute("aria-label", "Next track");
  nextButton.title = "Next track";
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
  if (state.playSource.type === "playlist") {
    const byPath = new Map(state.items.map((item) => [item.path, item]));
    const items = state.playSource.paths.map((path) => byPath.get(path)).filter(Boolean);
    if (items.length) return items;
    state.playSource = { type: "library" };
  }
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
  // anything parked with "Play next" jumps the regular order
  if (state.playNext.length) {
    const path = state.playNext.shift();
    savePlayNext();
    paintQueueBadge();
    const queued = itemByPath(path);
    if (queued) {
      startItem(queued);
      return;
    }
  }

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
  seekMedia(media, 0);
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

/* -------------------------------------------------------- playlists & queue */

const PLAYNEXT_KEY = "linkgo.playNext";

function itemByPath(path) {
  return state.items.find((item) => item.path === path) || null;
}

function loadPlayNext() {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYNEXT_KEY) || "[]");
    if (Array.isArray(saved)) {
      state.playNext = saved.filter((path) => typeof path === "string");
    }
  } catch (err) {
    state.playNext = [];
  }
  paintQueueBadge();
}

function savePlayNext() {
  try {
    localStorage.setItem(PLAYNEXT_KEY, JSON.stringify(state.playNext));
  } catch (err) {
    /* no storage: the queue simply lives for this session */
  }
}

function paintQueueBadge() {
  const count = state.playNext.length;
  queueCount.hidden = count === 0;
  queueCount.textContent = String(count);
  queueToggle.setAttribute("aria-pressed", String(!playNextSection.hidden));
  queueToggle.setAttribute("aria-label", count ? `Play next: ${count} queued` : "Play next: empty");
  if (!playNextSection.hidden) renderPlayNext();
}

function enqueueNext(item) {
  if (state.playing && state.playing.path === item.path) {
    flash("That track is already playing. Queue another one to follow it.");
    return;
  }
  if (state.playNext.includes(item.path)) {
    flash(`“${item.title}” is already queued up.`, false);
    return;
  }
  state.playNext.push(item.path);
  savePlayNext();
  paintQueueBadge();
  flash(`“${item.title}” plays after this one.`, false);
}

function renderPlayNext() {
  playNextList.innerHTML = state.playNext
    .map((path, index) => {
      const item = itemByPath(path);
      const title = item ? item.title : path.split("/").pop();
      const artist = item ? item.artist || "Unknown artist" : "Not in the library";
      const time = item && Number.isFinite(item.duration) ? clockText(item.duration) : "";
      return `
      <li class="pl-track">
        <button class="pl-track-open playnext-play" type="button" data-index="${index}" aria-label="Play ${escapeHtml(title)} now">
          <span class="pl-art pl-art-sm">${playlistCover([path])}</span>
          <span class="pl-track-lines">
            <span class="pl-track-title">${escapeHtml(title)}</span>
            <span class="pl-track-meta">${escapeHtml(artist)}</span>
          </span>
          <span class="pl-track-time">${time}</span>
        </button>
        <button class="pl-icon pl-remove playnext-remove" type="button" data-index="${index}" aria-label="Remove ${escapeHtml(title)} from the queue" title="Remove from the queue">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${TRASH_ICON}" fill="currentColor"/></svg>
        </button>
      </li>`;
    })
    .join("");
  playNextClear.disabled = state.playNext.length === 0;
  playNextNote.textContent = state.playNext.length
    ? `${state.playNext.length} track${state.playNext.length === 1 ? "" : "s"} lined up after the current one.`
    : "Nothing queued yet. The arrow button on a row parks that track after the one playing.";
}

function openPlayNext() {
  closePanels();
  playNextSection.hidden = false;
  renderPlayNext();
  paintQueueBadge();
}

function playQueued(index) {
  const [path] = state.playNext.splice(index, 1);
  if (!path) return;
  savePlayNext();
  paintQueueBadge();
  const item = itemByPath(path);
  if (!item) {
    flash("That file left the library, so it cannot play.");
    return;
  }
  startItem(item);
}

playNextList.addEventListener("click", (event) => {
  const play = event.target.closest(".playnext-play");
  if (play) {
    playQueued(Number(play.dataset.index));
    return;
  }
  const remove = event.target.closest(".playnext-remove");
  if (remove) {
    state.playNext.splice(Number(remove.dataset.index), 1);
    savePlayNext();
    paintQueueBadge();
  }
});

playNextClear.addEventListener("click", () => {
  state.playNext = [];
  savePlayNext();
  paintQueueBadge();
});

queueToggle.addEventListener("click", () => {
  if (playNextSection.hidden) openPlayNext();
  else {
    playNextSection.hidden = true;
    paintQueueBadge();
  }
});

$("playnext-close").addEventListener("click", () => {
  playNextSection.hidden = true;
  paintQueueBadge();
});

async function fetchPlaylists() {
  const response = await fetch("/api/playlists");
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || "Could not read the playlists.");
  state.playlists = Array.isArray(data.playlists) ? data.playlists : [];
  return state.playlists;
}

function playlistCover(paths) {
  const first = paths.map(itemByPath).find((item) => item && item.cover);
  if (first) {
    return `<img src="/api/cover?path=${encodeURIComponent(first.path)}" alt="" loading="lazy" decoding="async">`;
  }
  return `<span class="pl-art-note" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="${NOTE_ICON}" fill="currentColor"/></svg></span>`;
}

function playlistMeta(row) {
  const items = row.paths.map(itemByPath).filter(Boolean);
  const seconds = items.reduce((sum, item) => sum + (Number.isFinite(item.duration) ? item.duration : 0), 0);
  const count = `${row.count} ${row.count === 1 ? "track" : "tracks"}`;
  return seconds >= 60 ? `${count} · ${Math.round(seconds / 60)} min` : count;
}

function playlistTrackRow(row, path) {
  const item = itemByPath(path);
  const title = item ? item.title : path.split("/").pop();
  const artist = item ? item.artist || "Unknown artist" : "Not in the library";
  const time = item && Number.isFinite(item.duration) ? clockText(item.duration) : "";
  const playing = state.playing && state.playing.path === path;
  const cover = item && item.cover
    ? `<img src="/api/cover?path=${encodeURIComponent(path)}" alt="" loading="lazy" decoding="async">`
    : `<span class="pl-art-note" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15"><path d="${NOTE_ICON}" fill="currentColor"/></svg></span>`;
  return `
      <li class="pl-track${playing ? " is-playing" : ""}">
        <button class="pl-track-open" type="button" data-id="${row.id}" data-path="${encodeURIComponent(path)}" aria-label="Play ${escapeHtml(title)} from ${escapeHtml(row.name)}">
          <span class="pl-art pl-art-sm">${cover}</span>
          <span class="pl-track-lines">
            <span class="pl-track-title">${escapeHtml(title)}</span>
            <span class="pl-track-meta">${escapeHtml(artist)}</span>
          </span>
          <span class="pl-track-time">${time}</span>
        </button>
        <button class="pl-icon pl-remove" type="button" data-id="${row.id}" data-path="${encodeURIComponent(path)}" aria-label="Remove ${escapeHtml(title)} from ${escapeHtml(row.name)}" title="Remove from playlist">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${TRASH_ICON}" fill="currentColor"/></svg>
        </button>
      </li>`;
}

function playlistCard(row) {
  const open = state.openPlaylist === row.id;
  const tracks = row.paths.length
    ? row.paths.map((path) => playlistTrackRow(row, path)).join("")
    : `<li class="pl-empty">No tracks yet — use the + button on a library row.</li>`;
  return `
      <li class="pl-card">
        <div class="pl-card-head">
          <button class="pl-card-open" type="button" data-id="${row.id}" aria-expanded="${open}">
            <span class="pl-art pl-art-md">${playlistCover(row.paths)}</span>
            <span class="pl-card-text">
              <span class="pl-card-name">${escapeHtml(row.name)}</span>
              <span class="pl-card-meta">${escapeHtml(playlistMeta(row))}</span>
            </span>
          </button>
          <span class="pl-card-actions">
            <button class="pl-icon pl-play" type="button" data-id="${row.id}" aria-label="Play ${escapeHtml(row.name)}" title="Play playlist">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${PLAY_ICON}" fill="currentColor"/></svg>
            </button>
            <button class="pl-icon pl-export" type="button" data-id="${row.id}" aria-label="Save ${escapeHtml(row.name)} as an .m3u playlist" title="Save as .m3u">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${M3U_ICON}" fill="currentColor"/></svg>
            </button>
            <button class="pl-icon pl-delete" type="button" data-id="${row.id}" aria-label="Delete ${escapeHtml(row.name)}" title="Delete playlist">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${TRASH_ICON}" fill="currentColor"/></svg>
            </button>
          </span>
        </div>
        ${open ? `<ul class="pl-tracks">${tracks}</ul>` : ""}
      </li>`;
}

function renderPlaylistsList() {
  playlistsList.innerHTML = state.playlists.length
    ? state.playlists.map(playlistCard).join("")
    : `<li class="pl-empty">No playlists yet. Create one below, or use the + button on any library row.</li>`;
}

async function openPlaylists() {
  closePanels();
  state.openPlaylist = null;
  playlistsSection.hidden = false;
  playlistsList.innerHTML = `<li class="pl-empty">Loading…</li>`;
  try {
    await fetchPlaylists();
    renderPlaylistsList();
  } catch (err) {
    playlistsList.innerHTML = `<li class="pl-empty">${escapeHtml(err.message || "Could not read the playlists.")}</li>`;
  }
}

function playPlaylist(row, startPath = null) {
  const byPath = new Map(state.items.map((item) => [item.path, item]));
  const paths = row.paths.filter((path) => byPath.has(path));
  if (!paths.length) {
    flash("Every track in that playlist has left the library.");
    return;
  }
  const index = startPath ? Math.max(0, paths.indexOf(startPath)) : 0;
  state.playSource = { type: "playlist", id: row.id, name: row.name, paths };
  state.playNext = [];
  savePlayNext();
  paintQueueBadge();
  closePlaylistMenu();
  playlistsSection.hidden = true;
  flash(`Playing “${row.name}”.`, false);
  startItem(byPath.get(paths[index]));
}

/* the small anchored menu behind each row's + button — it never covers the
   library with a panel, it just drops under the row you clicked */

let menuTargets = [];

function renderPlaylistMenu() {
  playlistMenuList.innerHTML = state.playlists.length
    ? state.playlists
        .map(
          (row) => `
      <button class="pl-menu-item" type="button" data-id="${row.id}">
        <span class="pl-menu-name">${escapeHtml(row.name)}</span>
        <span class="pl-menu-count">${row.count}</span>
      </button>`
        )
        .join("")
    : `<p class="pl-menu-empty">No playlists yet — name one below.</p>`;
}

function closePlaylistMenu() {
  playlistMenu.hidden = true;
  menuTargets = [];
}

async function openPlaylistMenu(items, anchor) {
  const targets = Array.isArray(items) ? items : [items];
  if (!targets.length) return;
  closePanels();
  closePlaylistMenu();
  menuTargets = targets;
  playlistMenuTitle.textContent =
    targets.length === 1 ? `Add “${targets[0].title}” to` : `Add ${targets.length} files to`;
  playlistMenu.hidden = false;
  playlistMenu.style.left = "-9999px";
  playlistMenu.style.top = "0px";
  playlistMenuList.innerHTML = `<p class="pl-menu-empty">Loading…</p>`;
  playlistMenuName.value = "";
  try {
    await fetchPlaylists();
  } catch (err) {
    playlistMenuList.innerHTML = `<p class="pl-menu-empty">${escapeHtml(err.message || "Could not reach the local server.")}</p>`;
    return;
  }
  renderPlaylistMenu();

  const box = anchor.getBoundingClientRect();
  const size = playlistMenu.getBoundingClientRect();
  const left = Math.max(12, Math.min(box.right - size.width, window.innerWidth - size.width - 12));
  let top = box.bottom + 8;
  if (top + size.height > window.innerHeight - 12) top = Math.max(12, box.top - size.height - 8);
  playlistMenu.style.left = `${Math.round(left)}px`;
  playlistMenu.style.top = `${Math.round(top)}px`;
  const firstItem = playlistMenuList.querySelector(".pl-menu-item");
  (firstItem || playlistMenuName).focus({ preventScroll: true });
}

function rememberPlaylist(updated) {
  state.playlists = state.playlists.map((entry) => (entry.id === updated.id ? updated : entry));
}

playlistsList.addEventListener("click", async (event) => {
  const target = event.target;
  const holder = target.closest("[data-id]");
  const row = holder ? state.playlists.find((entry) => entry.id === holder.dataset.id) : null;
  if (!row) return;

  const trackOpen = target.closest(".pl-track-open");
  if (trackOpen) {
    playPlaylist(row, decodeURIComponent(trackOpen.dataset.path));
    return;
  }

  if (target.closest(".pl-play")) {
    playPlaylist(row);
    return;
  }

  if (target.closest(".pl-card-open")) {
    state.openPlaylist = state.openPlaylist === row.id ? null : row.id;
    renderPlaylistsList();
    return;
  }

  try {
    const removeButton = target.closest(".pl-remove");
    if (removeButton) {
      const response = await fetch(`/api/playlists/${row.id}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: [decodeURIComponent(removeButton.dataset.path)] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not remove that track.");
      rememberPlaylist(data.playlist);
      renderPlaylistsList();
      return;
    }

    if (target.closest(".pl-export")) {
      const response = await fetch(`/api/playlists/${row.id}/m3u`, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not save that playlist.");
      flash(`Saved “${data.path}” in your Music folder — open it in VLC, IINA or any player.`, false);
      return;
    }

    if (target.closest(".pl-delete")) {
      if (!window.confirm(`Delete “${row.name}”? The files stay in your library.`)) return;
      const response = await fetch(`/api/playlists/${row.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not delete that playlist.");
      state.playlists = state.playlists.filter((entry) => entry.id !== row.id);
      if (state.openPlaylist === row.id) state.openPlaylist = null;
      if (state.playSource.type === "playlist" && state.playSource.id === row.id) {
        state.playSource = { type: "library" };
      }
      renderPlaylistsList();
      flash(`Deleted “${row.name}”. The files are still in the library.`, false);
    }
  } catch (err) {
    flash(err.message || "Could not reach the local server.");
  }
});

playlistMenuList.addEventListener("click", async (event) => {
  const button = event.target.closest(".pl-menu-item");
  const targets = menuTargets;
  if (!button || !targets.length) return;
  try {
    const response = await fetch(`/api/playlists/${button.dataset.id}/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: targets.map((item) => item.path) }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not add that track.");
    rememberPlaylist(data.playlist);
    const added = data.playlist.name;
    const many = targets.length > 1;
    closePlaylistMenu();
    if (!playlistsSection.hidden) renderPlaylistsList();
    if (many) clearSelection();
    flash(many ? `Added ${targets.length} files to “${added}”.` : `Added to “${added}”.`, false);
  } catch (err) {
    flash(err.message || "Could not reach the local server.");
  }
});

playlistMenuForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = playlistMenuName.value.trim();
  if (!name) {
    playlistMenuName.focus();
    return;
  }
  const targets = menuTargets;
  if (!targets.length) return;
  try {
    const response = await fetch("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, paths: targets.map((item) => item.path) }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not create that playlist.");
    state.playlists = [...state.playlists, data.playlist];
    const created = data.playlist.name;
    const many = targets.length > 1;
    closePlaylistMenu();
    if (!playlistsSection.hidden) renderPlaylistsList();
    if (many) clearSelection();
    flash(
      many ? `Created “${created}” with ${targets.length} files.` : `Created “${created}” with that track.`,
      false
    );
  } catch (err) {
    flash(err.message || "Could not reach the local server.");
  }
});

document.addEventListener("click", (event) => {
  if (playlistMenu.hidden) return;
  if (
    event.target.closest("#playlist-menu") ||
    event.target.closest(".row-add") ||
    event.target.closest("#selection-add")
  )
    return;
  closePlaylistMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !playlistMenu.hidden) closePlaylistMenu();
});

playlistForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = playlistName.value.trim();
  if (!name) {
    playlistName.focus();
    return;
  }
  const createButton = $("playlist-create");
  createButton.disabled = true;
  try {
    const response = await fetch("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not create that playlist.");
    state.playlists = [...state.playlists, data.playlist];
    playlistName.value = "";
    renderPlaylistsList();
    flash(`Created “${data.playlist.name}”.`, false);
  } catch (err) {
    flash(err.message || "Could not reach the local server.");
  } finally {
    createButton.disabled = false;
  }
});

$("open-playlists").addEventListener("click", () => openPlaylists());
$("playlists-close").addEventListener("click", () => {
  playlistsSection.hidden = true;
});

loadPlayNext();

/* --------------------------------------------------------------- lyrics */

let lyricsPreferred = true;
let lyricsCurrentLine = -1;
let lyricsCurrentWord = -1;
let lyricsTimes = [];
let lyricsRequest = 0;
let lyricsPath = null;
let lyricsMissed = false;

/* A per-file offset, in seconds, for lyrics timed against another master.
   Positive values hold the lyrics back, negative ones pull them forward. */
const LYRICS_OFFSET_KEY = "linkgo.lyricsOffset";
const LYRICS_OFFSET_STEP = 0.5;
const LYRICS_OFFSET_LIMIT = 10;
let lyricsOffset = 0;

function savedLyricsOffset(path) {
  try {
    const saved = JSON.parse(localStorage.getItem(LYRICS_OFFSET_KEY) || "{}");
    const value = Number(saved && saved[path]);
    return Number.isFinite(value) ? value : 0;
  } catch (err) {
    return 0;
  }
}

function rememberLyricsOffset(path, value) {
  try {
    const saved = JSON.parse(localStorage.getItem(LYRICS_OFFSET_KEY) || "{}");
    const map = saved && typeof saved === "object" ? saved : {};
    if (value) map[path] = value;
    else delete map[path];
    localStorage.setItem(LYRICS_OFFSET_KEY, JSON.stringify(map));
  } catch (err) {
    /* no storage: the offset still applies until the page is reloaded */
  }
}

function paintLyricsOffset() {
  const synced = lyricsTimes.length > 0 && Boolean(lyricsPath);
  lyricsOffsetValue.textContent = `${lyricsOffset > 0 ? "+" : ""}${lyricsOffset.toFixed(1)} s`;
  lyricsOffsetValue.classList.toggle("is-set", lyricsOffset !== 0);
  lyricsEarlier.disabled = !synced || lyricsOffset <= -LYRICS_OFFSET_LIMIT;
  lyricsLater.disabled = !synced || lyricsOffset >= LYRICS_OFFSET_LIMIT;
}

function nudgeLyrics(step) {
  if (!lyricsPath || !lyricsTimes.length) return;
  lyricsOffset = Math.max(-LYRICS_OFFSET_LIMIT, Math.min(LYRICS_OFFSET_LIMIT, lyricsOffset + step));
  rememberLyricsOffset(lyricsPath, lyricsOffset);
  paintLyricsOffset();
  paintLyrics(currentMedia() ? currentMedia().currentTime : 0);
}

/* the list scrolls itself: scrollIntoView would drag the library with it, and
   the line has to land in view even when smooth scrolling is off */
function scrollLyricsToCurrent(smooth = true) {
  const row = lyricsLines.children[lyricsCurrentLine];
  if (!row) return;
  const still = !smooth || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  lyricsLines.scrollTo({
    top: Math.max(0, row.offsetTop - lyricsLines.clientHeight / 2 + row.offsetHeight / 2),
    behavior: still ? "auto" : "smooth",
  });
}

function setLyricsOpen(open) {
  lyricsPreferred = open;
  lyricsSection.hidden = !open;
  // a panel opened mid-song starts on the line being sung, without waiting for
  // the next line to change
  if (open) requestAnimationFrame(() => scrollLyricsToCurrent(false));
  lyricsToggle.setAttribute("aria-pressed", String(open));
  lyricsToggle.setAttribute("aria-label", open ? "Hide lyrics" : "Show lyrics");
  lyricsToggle.disabled = !state.playing;
}

function paintLyrics(time) {
  if (lyricsSection.hidden || !lyricsTimes.length) return;
  const at = time - lyricsOffset + 0.25;
  let index = -1;
  for (let cursor = 0; cursor < lyricsTimes.length; cursor += 1) {
    if (lyricsTimes[cursor] <= at) index = cursor;
    else break;
  }
  const rows = lyricsLines.children;

  if (index !== lyricsCurrentLine) {
    if (rows[lyricsCurrentLine]) rows[lyricsCurrentLine].classList.remove("is-current");
    lyricsCurrentLine = index;
    lyricsCurrentWord = -1;
    if (rows[index]) {
      rows[index].classList.add("is-current");
      scrollLyricsToCurrent();
    }
  }

  if (index < 0 || !rows[index]) return;
  const wordSpans = rows[index].querySelectorAll(".lyric-word");
  if (!wordSpans.length) return;

  let wordIndex = -1;
  wordSpans.forEach((span, position) => {
    if (Number(span.dataset.time) <= at) wordIndex = position;
  });
  if (wordIndex === lyricsCurrentWord) return;
  wordSpans.forEach((span, position) => {
    span.classList.toggle("is-sung", position < wordIndex);
    span.classList.toggle("is-word", position === wordIndex);
  });
  lyricsCurrentWord = wordIndex;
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
  lyricsCurrentWord = -1;
  lyricsLines.innerHTML = "";
  lyricsPath = item.path;
  lyricsOffset = savedLyricsOffset(item.path);
  paintLyricsOffset();
  lyricsTitle.textContent = item.title;
  lyricsArtist.textContent = item.artist || "Unknown artist";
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
      .map((line) => {
        if (!data.synced) return `<li>${escapeHtml(line || "♪")}</li>`;
        const words = line.words || [];
        if (!words.length) return `<li>${escapeHtml(line.text || "♪")}</li>`;
        const spans = words
          .map((word) => `<span class="lyric-word" data-time="${word.time}">${escapeHtml(word.text)}</span>`)
          .join("");
        return `<li class="has-words">${spans}</li>`;
      })
      .join("");
    const credit = `${data.artist || item.artist} · ${data.title || item.title}`;
    lyricsStatus.textContent = data.synced
      ? `${credit} — ${data.wordSync ? "word-synced" : "synced"} lyrics from ${data.source || "LRCLIB"}.`
      : `${credit} — lyrics from ${data.source || "LRCLIB"} (not time-synced).`;
    paintLyricsOffset();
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

lyricsEarlier.addEventListener("click", () => nudgeLyrics(-LYRICS_OFFSET_STEP));
lyricsLater.addEventListener("click", () => nudgeLyrics(LYRICS_OFFSET_STEP));
lyricsRecheck.addEventListener("click", recheckLyrics);
lyricsClose.addEventListener("click", () => setLyricsOpen(false));

function refreshClock() {
  const media = currentMedia();
  if (state.playing && state.playing.streaming) {
    clock.textContent = "LIVE";
    return;
  }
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

/* iOS tears the page's audio session down the moment a track reaches its natural
   end, and a session torn down in the background cannot be opened again there:
   the next track loads but sits paused until Linkgo is brought forward. A looping
   element never "ends" — it wraps to 0:00 — so the session stays alive and the
   queue keeps moving with the screen locked. The wrap is detected below and
   treated exactly like an ended track. */
audioEl.loop = true;

let lastAudioTime = 0;
/* A seek we ask for — or one the listener drags — moves the clock in a way that
   can look like a wrap. The first clock tick after a seek is never trusted. */
let skipNextWrap = false;

function suppressWrap() {
  skipNextWrap = true;
}

function seekMedia(media, time) {
  suppressWrap();
  try {
    media.currentTime = time;
  } catch (err) {
    /* some containers refuse an early seek — playback still resumes */
  }
}

function handleTrackEnd(media, natural = false) {
  refreshClock();
  if (state.playing && state.playing.streaming) return;
  if (media !== currentMedia()) return;
  // repeat one is already handled: the loop restarted the track in place
  if (state.repeat === "one") {
    if (!media.loop) replayCurrent();
    return;
  }
  setTransport(false);
  const before = state.playing ? state.playing.path : null;
  nextTrack({ fromEnded: true });
  const unchanged = state.playing ? state.playing.path === before : true;
  // the queue ran out: a looping last track would otherwise play for ever
  if (natural && unchanged) {
    media.pause();
    seekMedia(media, 0);
  }
}

/* A track that reaches its end rewinds to zero on its own. Seeing the clock jump
   back from the tail to the head is what "ended" would have told us. */
audioEl.addEventListener("timeupdate", () => {
  const duration = audioEl.duration;
  const now = audioEl.currentTime;
  const wrapped =
    Number.isFinite(duration) &&
    duration > 1 &&
    !audioEl.paused &&
    lastAudioTime > duration - 1.2 &&
    now < 1.2 &&
    !skipNextWrap;
  lastAudioTime = now;
  skipNextWrap = false;
  if (wrapped) handleTrackEnd(audioEl, true);
});

// a fresh src counts from zero again
audioEl.addEventListener("loadedmetadata", () => {
  lastAudioTime = 0;
});
audioEl.addEventListener("emptied", () => {
  lastAudioTime = 0;
});

[audioEl, videoEl].forEach((media) => {
  media.addEventListener("play", () => {
    setTransport(true);
    paintSessionState();
    if (!rafId) rafId = requestAnimationFrame(drawMeter);
  });
  media.addEventListener("pause", () => {
    setTransport(false);
    paintSessionState();
  });
  media.addEventListener("ended", () => handleTrackEnd(media, true));
  media.addEventListener("timeupdate", refreshClock);
  media.addEventListener("loadedmetadata", refreshClock);
  media.addEventListener("error", () => {
    if (media.getAttribute("src")) flash("That file could not be played. It may still be downloading.");
  });
});

seek.addEventListener("input", () => {
  const media = currentMedia();
  if (!media || !Number.isFinite(media.duration) || media.duration <= 0) return;
  seekMedia(media, (Number(seek.value) / 1000) * media.duration);
});

playButton.addEventListener("click", togglePlayback);
prevButton.addEventListener("click", () => {
  if (state.playing && state.playing.streaming) {
    stepChannel(-1);
    return;
  }
  previousTrack();
});
nextButton.addEventListener("click", () => {
  if (state.playing && state.playing.streaming) {
    stepChannel(1);
    return;
  }
  nextTrack();
});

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

  /* A live stream has nothing to seek, so the arrows change channel instead. */
  if (state.playing && state.playing.streaming) {
    event.preventDefault();
    stepChannel(event.key === "ArrowRight" ? 1 : -1);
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
    const choice = button.dataset.mode;
    state.mode = ["video", "images"].includes(choice) ? choice : "audio";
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
  if (event.target.closest(".q-show")) {
    fetch("/api/images/reveal", { method: "POST" }).catch(() => flash("Could not open the images folder."));
    return;
  }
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

  if (event.target.closest(".row-check")) {
    if (!event.target.matches("input")) return; // the label forwards a second click to its box
    if (event.target.checked) state.selected.add(path);
    else state.selected.delete(path);
    row.classList.toggle("is-selected", event.target.checked);
    paintSelectionBar();
    return;
  }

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

  if (event.target.closest(".row-next")) {
    enqueueNext(item);
    return;
  }

  if (event.target.closest(".row-add")) {
    openPlaylistMenu(item, event.target.closest(".row-add"));
    return;
  }

  if (event.target.closest(".row-trash")) {
    if (!window.confirm(`Move “${item.title}” to the Trash?`)) return;
    try {
      const response = await fetch("/api/trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: [path] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not move that file to the Trash.");
      stopPlaybackIfPlaying(new Set([path]));
      flash(`Moved “${item.title}” to the Trash.`, false);
      await loadLibrary();
    } catch (err) {
      flash(err.message || "Could not move that file to the Trash.");
    }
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
    state.playSource = { type: "library" };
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

chipButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const name = button.dataset.chip;
    if (!(name in CHIP_TESTS)) return;
    state.chips[name] = !state.chips[name];
    state.editing = null;
    paintChips();
    renderLibrary();
  });
});

if (sortInput) sortInput.addEventListener("change", () => {
  state.sort = SORT_ORDERS.includes(sortInput.value) ? sortInput.value : "added";
  try {
    localStorage.setItem(SORT_KEY, state.sort);
  } catch (err) {
    /* the choice still holds for this visit */
  }
  state.editing = null;
  renderLibrary();
});

selectionClearButton.addEventListener("click", clearSelection);

selectionAddButton.addEventListener("click", () => {
  const items = Array.from(state.selected)
    .map((path) => state.items.find((item) => item.path === path))
    .filter(Boolean);
  if (!items.length) return;
  openPlaylistMenu(items, selectionAddButton);
});

selectionTrashButton.addEventListener("click", async () => {
  const paths = Array.from(state.selected);
  const count = paths.length;
  if (!count) return;
  const first = state.items.find((item) => item.path === paths[0]);
  const ask =
    count === 1
      ? `Move “${first ? first.title : paths[0]}” to the Trash?`
      : `Move ${count} files to the Trash?`;
  if (!window.confirm(ask)) return;
  selectionTrashButton.disabled = true;
  try {
    const response = await fetch("/api/trash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not move those files to the Trash.");
    stopPlaybackIfPlaying(new Set(paths));
    state.selected.clear();
    paintSelectionBar();
    flash(`Moved ${count === 1 ? "1 file" : `${count} files`} to the Trash.`, false);
    await loadLibrary();
  } catch (err) {
    flash(err.message || "Could not move those files to the Trash.");
  } finally {
    selectionTrashButton.disabled = false;
  }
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
let recordMode = "audio";
let recordMime = "audio/webm";

const recordModeButtons = Array.from(document.querySelectorAll("[data-record-mode]"));

function paintRecordMode() {
  recordModeButtons.forEach((button) => {
    const on = button.dataset.recordMode === recordMode;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", String(on));
  });
}

function videoMime() {
  const options = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return options.find((type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || "video/webm";
}

recordModeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (activeRecorder && activeRecorder.state === "recording") return;
    recordMode = button.dataset.recordMode === "video" ? "video" : "audio";
    paintRecordMode();
    recordStatus.textContent = "";
  });
});

const captureConstraints = {
  channelCount: 2,
  sampleRate: 48000,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

const pasteSection = $("paste-surface");
const pasteTagline = $("paste-tagline");
const imagesSurface = $("images-surface");
const convertSurface = $("convert-surface");
const watchSection = $("watch-surface");
const surfaceTabs = Array.from(document.querySelectorAll("[data-surface]"));

// Where the page stood when the Channels tab was opened. That tab locks the page
// to the window, and the browser lets go of the scroll position while it is up,
// so it is kept here and put back on the way out.
let channelsReturnScroll = 0;

function showSurface(name) {
  const target = ["record", "channels", "images", "watch", "convert"].includes(name) ? name : "paste";
  if (target !== "record" && activeRecorder && activeRecorder.state === "recording") {
    recordStatus.textContent = "Stop the recording before leaving this tab.";
    return;
  }
  pasteSection.hidden = target !== "paste";
  pasteTagline.hidden = target !== "paste";
  recorderSection.hidden = target !== "record";
  channelsSurface.hidden = target !== "channels";
  imagesSurface.hidden = target !== "images";
  convertSurface.hidden = target !== "convert";
  watchSection.hidden = target !== "watch";
  // The Channels tab is its own room: the library, the panels that belong to it
  // and the masthead buttons that act on it leave the page while it is open,
  // and come back exactly as they were on the other two tabs. Nothing here
  // touches the library's state — it simply is not drawn.
  const wasChannels = document.body.classList.contains("channels-mode");
  if (!wasChannels && target === "channels") channelsReturnScroll = window.scrollY;
  document.body.classList.toggle("channels-mode", target === "channels");
  // The Images tab is about pictures only: the library and its panels leave the
  // page while it is open, exactly as they do on the Channels tab.
  document.body.classList.toggle("images-mode", target === "images");
  const wasWatch = document.body.classList.contains("watch-mode");
  document.body.classList.toggle("watch-mode", target === "watch");
  // Leaving Watch from far down the page left the library out of sight on a
  // phone until a reload, and coming back landed in the middle of the list.
  // Both ways in and out start at the top.
  if (wasWatch !== (target === "watch")) window.scrollTo(0, 0);
  surfaceTabs.forEach((tab) => {
    const on = tab.dataset.surface === target;
    tab.classList.toggle("is-on", on);
    tab.setAttribute("aria-selected", String(on));
  });
  if (target === "record") {
    recordStatus.textContent = "";
    $("record-title").focus({ preventScroll: true });
  } else if (target === "channels") {
    loadSavedChannels();
    channelsUrl.focus({ preventScroll: true });
  } else if (target === "images") {
    loadImages();
  } else if (target === "watch") {
    // The picture stays loaded while the tab is away; it owns the session again
    // as soon as this tab is back, so the transport and lock screen agree.
    if (watchState.item) watchState.active = true;
    else pauseWatch();
    wQuery.focus({ preventScroll: true });
    loadWatchTemp(true); // the count by the button; silent when the folder cannot be read
  } else if (target === "convert") {
    convertPick.focus({ preventScroll: true });
  } else {
    $("links").focus({ preventScroll: true });
  }
  if (wasChannels && target !== "channels" && channelsReturnScroll) {
    const restore = channelsReturnScroll;
    channelsReturnScroll = 0;
    requestAnimationFrame(() => window.scrollTo(0, restore));
  }
}

surfaceTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    // The picture would keep playing with no controls once this tab is gone.
    if (tab.dataset.surface !== "watch") {
      pauseWatch();
      watchState.active = false;
      paintSessionState();
    }
    showSurface(tab.dataset.surface);
  });
});

async function startRecording() {
  recordStatus.textContent = "";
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

  // Audio mode drops the picture; Video mode keeps these tracks alive below.
  const [track] = audioTracks;
  try {
    // Chrome's default tab path is the mono voice-call pipeline; ask for plain stereo.
    await track.applyConstraints(captureConstraints);
  } catch (err) {
    /* keep whatever Chrome handed us */
  }
  const settings = track.getSettings ? track.getSettings() : {};
  const videoTracks = recordMode === "video" ? stream.getVideoTracks() : [];
  if (!videoTracks.length) stream.getVideoTracks().forEach((video) => video.stop());
  const keepVideo = videoTracks.length > 0;
  recordMime = keepVideo
    ? videoMime()
    : MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
  recordStream = stream;
  recordChunks = [];
  activeRecorder = new MediaRecorder(
    keepVideo ? new MediaStream([...audioTracks, ...videoTracks]) : new MediaStream(audioTracks),
    {
      mimeType: recordMime,
      audioBitsPerSecond: keepVideo ? 192000 : 256000,
      ...(keepVideo ? { videoBitsPerSecond: 8000000 } : {}),
    }
  );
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
  recordModeButtons.forEach((button) => {
    button.disabled = true;
  });
  if (keepVideo) {
    recordStatus.textContent = "Recording the tab and its sound — play the video in the shared tab.";
  } else {
    const khz = settings.sampleRate ? Math.round(settings.sampleRate / 1000) : 48;
    const channels = settings.channelCount === 2 ? "stereo" : "mono";
    recordStatus.textContent = `Recording ${khz} kHz ${channels} — start the song in the shared tab.`;
    if (channels === "mono") {
      recordStatus.textContent += " Chrome gave a single channel, so this take will sound narrow.";
    }
  }
  stream.getTracks().forEach((shared) => shared.addEventListener("ended", stopRecording));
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
  recordModeButtons.forEach((button) => {
    button.disabled = false;
  });
  recordStatus.textContent = "Saving the take…";
}

async function saveRecording() {
  const videoTake = recordMime.startsWith("video/");
  const blob = new Blob(recordChunks, { type: videoTake ? "video/webm" : "audio/webm" });
  recordChunks = [];
  if (blob.size < 4096) {
    recordStatus.textContent = "That take was too short to save.";
    return;
  }
  const params = new URLSearchParams({
    title: $("record-title").value.trim(),
    artist: $("record-artist").value.trim(),
  });
  if (videoTake) params.set("mode", "video");
  try {
    const response = await fetch(`/api/record?${params}`, {
      method: "POST",
      headers: { "Content-Type": videoTake ? "video/webm" : "audio/webm" },
      body: blob,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      recordStatus.textContent = data.detail || "Could not save that recording.";
      return;
    }
    recordStatus.textContent = `Saved “${data.title}” as ${data.name || "a recording"} in your Music folder.`;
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
  playlistsSection.hidden = true;
  playNextSection.hidden = true;
  closePlaylistMenu();
  paintQueueBadge();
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
  document.body.classList.remove("video-open");
});



/* ------------------------------------------------------------------ channels */

const CHANNEL_KEY = "linkgo.channels";
const HLS_CDN = "https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js";
let hlsPlayer = null;

function savedChannelUrl() {
  try {
    return localStorage.getItem(CHANNEL_KEY) || "";
  } catch (err) {
    return "";
  }
}

function wantsHls(url) {
  return /m3u8/i.test(url);
}

/* Chromium answers "maybe" to canPlayType("application/vnd.apple.mpegurl") and
   then blocks the playlist it fetches (ORB), so a stream assigned straight to
   the video element dies with a media error. It can only really play HLS
   through hls.js; Safari keeps its native player. */
function prefersNativeHls() {
  const chromium = !!window.chrome || /Chromium|Edg\//.test(navigator.userAgent);
  return !chromium && Boolean(videoEl.canPlayType("application/vnd.apple.mpegurl"));
}

/* Live streams are not library items: they leave state.playing.streaming set so
   the clock, seek and the library walk stay out of the way. */
function stopStream() {
  if (hlsPlayer) {
    hlsPlayer.destroy();
    hlsPlayer = null;
  }
  if (state.playing && state.playing.streaming) {
    state.playing = null;
    videoEl.removeAttribute("src");
    videoEl.load();
  }
}

function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = HLS_CDN;
    script.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error("hls.js did not load.")));
    script.onerror = () =>
      reject(new Error("hls.js could not be fetched — check the connection, or open Linkgo in Safari."));
    document.head.appendChild(script);
  });
}

/* Chrome and Firefox cannot play HLS on their own; Safari can. hls.js is only
   fetched the first time a stream actually needs it. */
async function attachStream(channel, relayed = false) {
  if (hlsPlayer) {
    hlsPlayer.destroy();
    hlsPlayer = null;
  }
  videoEl.removeAttribute("src");
  const throughRelay = relayed || streamRelayed(channel);
  const url = throughRelay ? relayUrl(channel) : channel.url;
  if (wantsHls(channel.url) && !prefersNativeHls()) {
    try {
      const Hls = await loadHls();
      const player = new Hls({ enableWorker: true });
      hlsPlayer = player;
      player.on(Hls.Events.ERROR, (event, data) => {
        if (!data || !data.fatal) return;
        if (!throughRelay) {
          // A host that blocks the page but answers the server: play it through the relay.
          attachStream(channel, true);
          return;
        }
        flash(`${channel.name} stopped sending video.`);
      });
      player.loadSource(url);
      player.attachMedia(videoEl);
    } catch (err) {
      flash(err.message || "That stream needs a player this browser does not have.");
      return;
    }
  } else {
    videoEl.src = url;
  }
  videoEl.play().catch(() => {
    /* autoplay blocked: the transport button still starts it */
  });
}

/* A channel from a locked list is refused before anything is started. The page
   asks the server, because a stream that plays straight from its own host never
   reaches the relay where the lock is enforced. */
const lockedAnswers = new Map();

async function channelIsLocked(url) {
  if (!url) return false;
  if (lockedAnswers.has(url)) return lockedAnswers.get(url);
  try {
    const response = await fetch(`/api/channels/locked?u=${encodeURIComponent(url)}`);
    const data = await response.json().catch(() => ({}));
    const locked = Boolean(data.locked);
    lockedAnswers.set(url, locked);
    return locked;
  } catch (err) {
    return false;
  }
}

async function playChannel(channel) {
  if (await channelIsLocked(channel.url)) {
    flash(`${channel.name} is in a locked list. Unlock it with your PIN first.`);
    return;
  }
  stopStream();
  audioEl.pause();
  videoSurface.hidden = false;
  document.body.classList.add("video-open");
  state.playing = {
    path: channel.url,
    name: channel.name,
    title: channel.name,
    artist: channel.group || "Live stream",
    kind: "video",
    streaming: true,
  };
  nowTitle.textContent = channel.name;
  nowMeta.textContent = channel.group || "Live stream";
  playButton.disabled = false;
  seek.disabled = true;
  // Next to play, the arrows walk the channels on screen rather than a queue.
  const zappable = visibleChannelRows().length > 1;
  prevButton.disabled = !zappable;
  nextButton.disabled = !zappable;
  prevButton.setAttribute("aria-label", "Previous channel");
  prevButton.title = "Previous channel";
  nextButton.setAttribute("aria-label", "Next channel");
  nextButton.title = "Next channel";
  clock.textContent = "LIVE";
  setTransport(true);
  renderChannels();
  attachStream(channel);
}

/* Your name for a channel, when you gave it one; the list's name otherwise. */
function favoriteFor(url) {
  return state.favorites.find((row) => row.url === url) || null;
}

function favoriteLabel(channel) {
  const fav = favoriteFor(channel.url);
  return fav && fav.name ? fav.name : channel.name;
}

function channelMatches(channel) {
  if (state.channelFavOnly && !favoriteFor(channel.url)) return false;
  const groups = channel.groups || [];
  if (state.channelGroup && !groups.includes(state.channelGroup)) return false;
  const query = state.channelFilter.trim().toLowerCase();
  if (!query) return true;
  return (
    channel.name.toLowerCase().includes(query) ||
    favoriteLabel(channel).toLowerCase().includes(query) ||
    groups.some((group) => group.toLowerCase().includes(query))
  );
}

const CHANNEL_PAGE = 400;

function channelIsDead(channel) {
  return state.channelHealth[channel.url] === false;
}

/* --------------------------------------------------------------- all lists
   One search can look in every saved list. The list you have loaded is searched
   here, in the page, where its channels already are; the others are read once by
   the server and searched there, so a query never downloads a big playlist again.
   A channel found that way plays through the relay like any other: the server
   admits the addresses of the lists you chose to keep. */

let channelSearchSeq = 0;
let channelSearchTimer = 0;

function searchAllActive() {
  return state.channelAllLists && channelsFilter.value.trim() !== "";
}

function localSearchRows(query) {
  const lowered = query.toLowerCase();
  const listName = channelsHeading.textContent || "";
  return state.channels
    .filter((channel) => {
      const groups = channel.groups || [];
      return (
        channel.name.toLowerCase().includes(lowered) ||
        favoriteLabel(channel).toLowerCase().includes(lowered) ||
        groups.some((group) => group.toLowerCase().includes(lowered))
      );
    })
    .map((channel) => ({ ...channel, list: listName }));
}

/* The loaded list first, then what the other lists hold, each channel once. */
function searchResults() {
  const query = channelsFilter.value.trim();
  if (!query) return [];
  const seen = new Set();
  const rows = [];
  for (const row of localSearchRows(query).concat(state.channelFound)) {
    if (seen.has(row.url)) continue;
    seen.add(row.url);
    rows.push(row);
  }
  return rows;
}

/* Everything the grid is showing: the loaded list, or a search of them all. */
function visibleChannelRows() {
  let rows = searchAllActive() ? searchResults() : state.channels.filter(channelMatches);
  const locked = lockedUrls();
  if (locked.size) rows = rows.filter((channel) => !locked.has(channel.url));
  if (state.channelHideDead) rows = rows.filter((channel) => !channelIsDead(channel));
  return rows;
}

/* A row can come from the loaded list or from a search of the saved ones. */
function channelByUrl(url) {
  return (
    state.channels.find((entry) => entry.url === url) ||
    state.channelFound.find((entry) => entry.url === url) ||
    null
  );
}

function paintChannelScope() {
  channelsScope.hidden = state.channelLists.length === 0;
  channelsScope.setAttribute("aria-pressed", String(state.channelAllLists));
  const label = state.channelAllLists
    ? "All lists: click to search only the loaded list"
    : "Search every saved list, not only the one loaded";
  channelsScope.title = label;
  channelsScope.setAttribute("aria-label", label);
}

async function indexAllLists() {
  if (state.channelIndex) return true;
  channelsNote.textContent = "Reading your saved lists once, so one search can look in all of them…";
  try {
    const response = await fetch("/api/channels/index", { method: "POST" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not read your saved lists.");
    state.channelIndex = data;
    return true;
  } catch (err) {
    state.channelIndex = null;
    flash(err.message || "Could not read your saved lists.");
    return false;
  }
}

async function runAllListSearch() {
  const query = channelsFilter.value.trim();
  const token = ++channelSearchSeq;
  if (!query) {
    state.channelFound = [];
    state.channelFoundTotal = 0;
    renderChannels();
    return;
  }
  if (!state.channelLists.length || !(await indexAllLists())) {
    renderChannels();
    return;
  }
  if (token !== channelSearchSeq) return;
  try {
    const response = await fetch(`/api/channels/search?q=${encodeURIComponent(query)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not search your saved lists.");
    if (token !== channelSearchSeq) return;
    state.channelFound = Array.isArray(data.channels) ? data.channels : [];
    state.channelFoundTotal = Number(data.total) || state.channelFound.length;
    renderChannels();
    const found = searchResults().length;
    const rest = state.channelFoundTotal;
    channelsNote.textContent = `${found.toLocaleString()} channel${found === 1 ? "" : "s"} match “${query}” across your saved lists${
      rest > state.channelFound.length ? ` — the first ${state.channelFound.length.toLocaleString()} from the other lists are shown` : ""
    }. Click one to play it.`;
  } catch (err) {
    flash(err.message || "Could not search your saved lists.");
  }
}

/* The arrows and the player's own prev/next walk the channels on screen. */
function stepChannel(delta) {
  const rows = visibleChannelRows().slice(0, CHANNEL_PAGE);
  if (rows.length < 2) return;
  const current = state.playing && state.playing.streaming ? state.playing.path : "";
  const at = rows.findIndex((channel) => channel.url === current);
  const base = at < 0 ? (delta > 0 ? -1 : 0) : at;
  const channel = rows[(((base + delta) % rows.length) + rows.length) % rows.length];
  if (!channel) return;
  playChannel({ ...channel, name: favoriteLabel(channel) });
}

/* A channel's own headers (#EXTVLCOPT) can only be sent by the local server, and
   a host that refuses the page for a cross-origin fetch has to be read through
   it as well. Both play from the relay: same origin, so hls.js is happy. */
function relayUrl(channel) {
  const tail = channel.h ? `&h=${encodeURIComponent(channel.h)}` : "";
  return `/api/channels/stream?u=${encodeURIComponent(channel.url)}${tail}`;
}

function streamRelayed(channel) {
  return Boolean(channel.h) || state.channelHealth[channel.url] === "proxy";
}


function renderChannels() {
  const current = state.playing && state.playing.streaming ? state.playing.path : "";
  // One of the two is on screen: My channels for the Favourites view, the grid
  // otherwise — and a search of all lists is a grid view, so My channels steps
  // aside for it and comes back when the search ends.
  const favouritesView = state.channelFavOnly && state.favorites.length > 0 && !searchAllActive();
  channelsFavs.hidden = !favouritesView;
  channelsList.hidden = favouritesView;
  const rows = visibleChannelRows();
  if (!rows.length) {
    const empty = searchAllActive()
      ? "No channel in any saved list matches that search."
      : !state.channels.length
      ? "No list loaded yet."
      : state.channelFavOnly && !state.favorites.length
      ? "No favourites yet — star a channel to keep it here."
      : state.channelHideDead
      ? "No live channel matches that filter."
      : "No channel matches that filter.";
    channelsList.innerHTML = `<li class="ch-empty">${empty}</li>`;
    return;
  }
  // A real list can hold thousands; draw a screenful and let the filter do the rest.
  const shown = rows.slice(0, CHANNEL_PAGE);
  channelsList.innerHTML = shown
    .map((channel) => {
      const dead = channelIsDead(channel);
      const relayed = !dead && streamRelayed(channel);
      // A dead row says what went wrong, so "no signal" is not the whole answer.
      const why = dead ? state.channelWhy[channel.url] || "" : "";
      const kept = favoriteFor(channel.url);
      return `
      <li class="ch-card">
        <button class="ch-row${channel.url === current ? " is-playing" : ""}${dead ? " is-dead" : ""}" type="button" data-url="${encodeURIComponent(channel.url)}" aria-label="Play ${escapeHtml(favoriteLabel(channel))}">
          ${
            channel.logo
              ? `<img class="ch-logo" src="${escapeHtml(channel.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.removeAttribute('src')">`
              : '<span class="ch-logo" aria-hidden="true"></span>'
          }
          <span class="ch-lines">
            <span class="ch-name">${escapeHtml(favoriteLabel(channel))}</span>
            <span class="ch-group">${escapeHtml(
              channel.list
                ? `${channel.list}${(channel.groups || []).length ? ` · ${channel.groups.join(" · ")}` : ""}`
                : (channel.groups || []).join(" · ") || "Ungrouped"
            )}</span>
            ${
              dead
                ? `<span class="ch-state">no signal${why ? ` · ${escapeHtml(why)}` : ""}</span>`
                : relayed
                ? '<span class="ch-state">via relay</span>'
                : ""
            }
          </span>
        </button>
        ${starButton(channel.url, Boolean(kept), favoriteLabel(channel))}
        <button class="ch-card-lock" type="button" data-lock-url="${encodeURIComponent(channel.url)}" title="Lock this channel" aria-label="Lock ${escapeHtml(favoriteLabel(channel))} behind your PIN">${LOCK_ICON}</button>
      </li>`;
    })
    .join("");
  if (rows.length > shown.length) {
    channelsList.insertAdjacentHTML(
      "beforeend",
      `<li class="ch-empty">${rows.length - shown.length} more — narrow the filter to reach them.</li>`
    );
  }
}

const GROUPS_SHOWN = 12;

function paintChannelGroups() {
  // "Movies;Series" is one channel in two groups, so count each part on its own.
  const counts = new Map();
  state.channels.forEach((channel) => {
    (channel.groups || []).forEach((group) => counts.set(group, (counts.get(group) || 0) + 1));
  });
  const groups = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
  channelsGroups.hidden = groups.length === 0;
  if (!groups.length) {
    channelsGroups.innerHTML = "";
    return;
  }
  // The rail is the one scroller here, so a list of groups long enough to fill it
  // is cut to a readable dozen and offers the rest behind one row: expanding is
  // a choice, and until then the groups cannot push the saved lists out of reach.
  const listed = state.channelGroupsExpanded ? groups : groups.slice(0, GROUPS_SHOWN);
  const rows = [
    { value: "", label: "Favourites", count: state.favorites.length, fav: true },
    { value: "", label: "All channels", count: state.channels.length, fav: false },
  ].concat(listed.map((group) => ({ value: group, label: group, count: counts.get(group), fav: false })));
  const more =
    groups.length > listed.length
      ? `<li><button class="ch-group-row ch-groups-more" type="button" data-more="1">Show all ${groups.length} groups</button></li>`
      : "";
  channelsGroups.innerHTML = rows
    .map((row) => {
      const on = row.fav ? state.channelFavOnly : !state.channelFavOnly && row.value === state.channelGroup;
      return `
      <li>
        <button class="ch-group-row${on ? " is-on" : ""}" type="button" aria-current="${on ? "true" : "false"}" data-fav="${row.fav ? "1" : ""}" data-group="${encodeURIComponent(row.value)}">
          <span>${escapeHtml(row.label)}</span><span class="ch-count">${row.count.toLocaleString()}</span>
        </button>
      </li>`;
    })
    .join("") + more;
}

async function loadChannels(url) {
  channelsNote.textContent = "Reading the playlist…";
  channelsList.innerHTML = "";
  try {
    const response = await fetch("/api/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not read that playlist.");
    state.channels = Array.isArray(data.channels) ? data.channels : [];
    state.channelFilter = "";
    state.channelGroup = "";
    state.channelGroupsExpanded = false;
    state.channelAllLists = false;
    state.channelFound = [];
    state.channelFoundTotal = 0;
    state.channelIndex = null;
    channelsFilter.value = "";
    paintChannelScope();
    try {
      localStorage.setItem(CHANNEL_KEY, url);
    } catch (err) {
      /* storage can be off; the list simply is not remembered */
    }
    state.channelUrl = url;
    const savedRow = state.channelLists.find((row) => row.url === url);
    channelsHeading.textContent = savedRow ? savedRow.name : channelNameFromUrl(url);
    channelsSave.disabled = false;
    channelsCheck.disabled = false;
    channelsCheck.textContent = "Check streams";
    channelsHideWrap.hidden = !Object.keys(state.channelHealth).length;
    if (!channelsName.value.trim()) channelsName.value = channelNameFromUrl(url);
    const count = state.channels.length;
    channelsNote.textContent = data.truncated
      ? `${count.toLocaleString()} channels shown — the list is longer than the ${count.toLocaleString()}-channel limit, so it was cut there. The group menu and filter still search what is loaded.`
      : `${count} channel${count === 1 ? "" : "s"} in this list. Click one to play it.`;
    paintChannelGroups();
    paintChannelLists();
    renderChannels();

    // A saved chip shows the count from when it was saved; correct it when the list has moved on.
    const saved = state.channelLists.find((row) => row.url === url);
    if (saved && saved.count !== count) {
      saved.count = count;
      paintChannelLists();
      fetch(`/api/channels/lists/${saved.id}/count`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count }),
      }).catch(() => {
        /* the chip keeps the old count for this session */
      });
    }
  } catch (err) {
    state.channels = [];
    state.channelUrl = "";
    channelsHeading.textContent = "Channels";
    channelsSave.disabled = true;
    channelsCheck.disabled = true;
    paintChannelGroups();
    channelsNote.textContent = err.message || "Could not read that playlist.";
    renderChannels();
  }
}

function paintChannelCheck() {
  const rows = visibleChannelRows().slice(0, CHANNEL_PAGE);
  const targets = rows.map((channel) => channel.url);
  const known = targets.filter((url) => state.channelHealth[url] !== undefined);
  if (!known.length) return;
  const dead = known.filter((url) => state.channelHealth[url] === false).length;
  const live = known.length - dead;
  const parts = [
    searchAllActive()
      ? `${targets.length.toLocaleString()} found channels`
      : `${state.channels.length} channels`,
    `${live.toLocaleString()} answered`,
  ];
  if (dead) {
    const counts = new Map();
    known.forEach((url) => {
      if (state.channelHealth[url] !== false) return;
      const reason = state.channelWhy[url] || "no answer";
      counts.set(reason, (counts.get(reason) || 0) + 1);
    });
    const top = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, n]) => `${n} ${reason}`);
    parts.push(
      `${dead.toLocaleString()} no signal${top.length ? ` (${top.join(", ")})` : ""}${state.channelHideDead ? " (hidden)" : ""}`
    );
  }
  if (known.length < targets.length) parts.push(`${(targets.length - known.length).toLocaleString()} unchecked`);
  channelsNote.textContent = `${parts.join(" · ")}. Streams move between checks, so check again if one fails.`;
}

/* hls.js fetches the playlist through the page, so a channel whose host refuses
   cross-origin requests cannot play here even though the server can read it.
   Ask the browser itself before calling such a channel alive. */
async function browserCanPlay(url) {
  if (!wantsHls(url)) return true;
  try {
    const response = await fetch(url, { mode: "cors", cache: "no-store" });
    if (!response.ok) return false;
    const type = response.headers.get("content-type") || "";
    return !/json|html/i.test(type);
  } catch (err) {
    return false;
  }
}

/* Ask the relay itself, so a channel is never called playable on a guess. */
async function relayAnswers(channel) {
  if (!wantsHls(channel.url)) return false;
  try {
    const response = await fetch(relayUrl(channel), { cache: "no-store" });
    if (!response.ok) return false;
    return /mpegurl/i.test(response.headers.get("content-type") || "");
  } catch (err) {
    return false;
  }
}

async function checkChannels() {
  if (state.channelChecking) return;
  const targets = visibleChannelRows().slice(0, CHANNEL_PAGE);
  if (!targets.length) return;
  state.channelChecking = true;
  channelsCheck.disabled = true;
  channelsCheck.textContent = "Checking…";
  let checked = 0;
  for (let start = 0; start < targets.length; start += 25) {
    const batch = targets.slice(start, start + 25);
    try {
      const response = await fetch("/api/channels/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: batch.map((channel) => ({ url: channel.url, h: channel.h || "" })),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "The stream check stopped.");
      const reachable = data.results || {};
      const reasons = data.reasons || {};
      await Promise.all(
        batch.map(async (channel) => {
          if (!reachable[channel.url]) {
            state.channelHealth[channel.url] = false;
            state.channelWhy[channel.url] = reasons[channel.url] || "";
            return;
          }
          if (await browserCanPlay(channel.url)) {
            state.channelHealth[channel.url] = "direct";
            return;
          }
          // The page is not allowed to read this one, but the relay may still play it.
          if (await relayAnswers(channel)) {
            state.channelHealth[channel.url] = "proxy";
          } else {
            state.channelHealth[channel.url] = false;
            state.channelWhy[channel.url] = "the relay could not read it";
          }
        })
      );
    } catch (err) {
      flash(err.message || "The stream check stopped.");
      break;
    }
    checked = Math.min(start + batch.length, targets.length);
    channelsNote.textContent = `Checking streams… ${checked} of ${targets.length}.`;
    channelsHideWrap.hidden = false;
    renderChannels();
  }
  state.channelChecking = false;
  channelsCheck.textContent = "Check again";
  channelsCheck.disabled = !state.channels.length;
  if (checked) paintChannelCheck();
}

function channelNameFromUrl(url) {
  try {
    const stem = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return (
      stem
        .replace(/\.(m3u8?|txt)$/i, "")
        .replace(/[-_]+/g, " ")
        .trim()
        .slice(0, 80) || "Playlist"
    );
  } catch (err) {
    return "Playlist";
  }
}

/* The channels locked one by one, from whatever list they came from. */
async function fetchLockedChannels() {
  try {
    const response = await fetch("/api/channels/locks");
    const data = await response.json().catch(() => ({}));
    state.lockedChannels = Array.isArray(data.channels) ? data.channels : [];
  } catch (err) {
    /* keep what this session already knows */
  }
}

function lockedUrls() {
  return new Set(state.lockedChannels.map((row) => row.url));
}

async function fetchChannelLists() {
  try {
    const response = await fetch("/api/channels/lists");
    const data = await response.json().catch(() => ({}));
    state.channelLists = Array.isArray(data.lists) ? data.lists : [];
    state.pinSet = Boolean(data.pinSet);
  } catch (err) {
    state.channelLists = [];
  }
  await fetchLockedChannels();
  paintChannelLists();
}

/* A locked list is not in the rail at all: one line says how many are locked,
   and the PIN is what brings them back. */
const LOCK_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="5" y="10" width="14" height="10" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';

function paintChannelLists() {
  const open = state.channelLists.filter((row) => !row.locked);
  const locked = lockedParts();
  channelsSaved.hidden = state.channelLists.length === 0;
  channelsPin.hidden = false;
  channelsPin.textContent = state.pinSet ? "Change PIN" : "Set a PIN";
  channelsPinForget.hidden = !state.pinSet;
  paintChannelScope();
  channelsSaved.innerHTML =
    open
      .map(
        (row) => `
      <li class="ch-saved-chip${row.url === state.channelUrl ? " is-on" : ""}">
        <button class="ch-saved-open" type="button" data-url="${encodeURIComponent(row.url)}" aria-current="${row.url === state.channelUrl ? "true" : "false"}" aria-label="Load ${escapeHtml(row.name)}">
          <span>${escapeHtml(row.name)}</span>
          <span class="ch-saved-count">${row.count || 0}</span>
        </button>
        <button class="ch-saved-lock" type="button" data-lock="${row.id}" title="Lock this list" aria-label="Lock ${escapeHtml(row.name)} behind your PIN">${LOCK_ICON}</button>
        <button class="ch-saved-remove" type="button" data-id="${row.id}" aria-label="Remove ${escapeHtml(row.name)} from the saved lists">×</button>
      </li>`
      )
      .join("") +
    (locked.total
      ? `<li class="ch-saved-chip ch-saved-locked">
        <button class="ch-saved-unlock" type="button" aria-label="Show what is locked: ${escapeHtml(locked.label)}" title="Show what is locked">${LOCK_ICON}<span>${escapeHtml(locked.label)} locked</span></button>
      </li>`
      : "");
}

/* ------------------------------------------------- the PIN on a locked list */

let pinPending = null;
/* The PIN is held only while this page lives, and only so the panel of locks
   can open one thing at a time after checking it once. */
let lockPin = "";

function lockedParts() {
  const lists = state.channelLists.filter((row) => row.locked).length;
  const channels = state.lockedChannels.length;
  const parts = [];
  if (lists) parts.push(`${lists} list${lists === 1 ? "" : "s"}`);
  if (channels) parts.push(`${channels} channel${channels === 1 ? "" : "s"}`);
  return { lists, channels, total: lists + channels, label: parts.join(" · ") };
}

function lockedCount() {
  const parts = lockedParts();
  return parts.total;
}

/* Everything a PIN opens: the lists and the channels locked on their own. */
function unlockNote() {
  const lists = state.channelLists.filter((row) => row.locked).length;
  const channels = state.lockedChannels.length;
  const parts = [];
  if (lists) parts.push(`${lists} locked list${lists === 1 ? "" : "s"}`);
  if (channels) parts.push(`${channels} locked channel${channels === 1 ? "" : "s"}`);
  return `Enter your PIN to bring ${parts.join(" and ") || "everything locked"} back.`;
}

function openPinDialog(action, row) {
  pinPending = { action, row };
  const lockingChannel = action === "lockchannel";
  const locking = action === "lock" || lockingChannel;
  const changing = action === "change";
  const setting = action === "set";
  const resetting = action === "reset";
  // A lock made before any PIN exists is where the PIN gets chosen: once.
  const choosing = setting || (locking && !state.pinSet);
  pinNew.hidden = !changing;
  pinNew.value = "";
  pinInput.hidden = resetting;
  pinForgot.hidden = action !== "unlock" && action !== "review";
  pinInput.value = "";
  pinInput.setAttribute("aria-label", changing ? "Current four-digit PIN" : "Four-digit PIN");
  if (resetting) {
    pinTitle.textContent = "Reset the PIN?";
    pinNote.textContent =
      "This deletes the PIN and opens every locked list and channel. Nothing stays locked, and a new PIN is needed before anything can be locked again.";
  } else if (changing) {
    pinTitle.textContent = "Change your PIN";
    pinNote.textContent =
      "Enter the PIN you have now, then the new one. The old digits stop working the moment this is saved.";
  } else if (choosing) {
    pinTitle.textContent = locking ? `Choose a PIN to lock ${row.name}` : "Set your PIN";
    pinNote.textContent = locking
      ? "Four digits, asked once: after this a padlock locks in one click, and the digits come back only to open something. Forgot them? Forgot PIN? clears everything."
      : "Four digits. A padlock then locks a list or a channel in one click, and the digits are only asked to open something again. If they are forgotten, Forgot PIN? under the lists clears them and opens everything.";
  } else if (locking) {
    pinTitle.textContent = `Lock ${row.name}`;
    const hidden = lockingChannel ? "the channel leaves every list" : "the list leaves the rail";
    pinNote.textContent = `Enter your PIN. Once it is locked ${hidden}, the search and the player until you unlock it.`;
  } else if (action === "review") {
    pinTitle.textContent = "Locked lists and channels";
    pinNote.textContent =
      "Enter your PIN to see what is locked, and to open one thing without opening everything.";
  } else {
    pinTitle.textContent = "Unlock";
    pinNote.textContent = unlockNote();
  }
  pinGo.textContent = resetting
    ? "Reset and open"
    : changing
      ? "Save new PIN"
      : choosing
        ? locking
          ? "Set PIN and lock"
          : "Save PIN"
        : action === "review"
          ? "Show"
          : "Unlock";
  pinBackdrop.hidden = false;
  if (!resetting) pinInput.focus();
  else pinGo.focus();
}

function closePinDialog() {
  pinBackdrop.hidden = true;
  pinPending = null;
  pinInput.value = "";
  pinInput.hidden = false;
  pinNew.value = "";
  pinNew.hidden = true;
  pinForgot.hidden = true;
}

/* ------------------------------------------------- what is locked, and where */

/* One place that says what the PIN is hiding: the lists and the channels, by
   name, each with its own key. Opening one leaves the rest where they are. */
function renderLocks() {
  const parts = lockedParts();
  const lists = state.channelLists.filter((row) => row.locked);
  const channels = state.lockedChannels;
  lockNote.textContent = parts.total
    ? "Hidden from every list, the search and the player. Open one below, or open everything."
    : "Nothing is locked. Press a padlock on a card, or on a saved list, to put it behind your PIN.";
  lockBody.innerHTML =
    (lists.length
      ? `<p class="lock-cap">Locked lists (${lists.length})</p>
        <ul class="lock-list">${lists
          .map(
            (row) => `<li>
              <span class="lock-name">${escapeHtml(row.name)}</span>
              <span class="lock-meta">${row.count || 0} channel${row.count === 1 ? "" : "s"}</span>
              <button class="ghost lock-open" type="button" data-unlock-list="${row.id}" aria-label="Unlock ${escapeHtml(row.name)}">Unlock</button>
            </li>`
          )
          .join("")}</ul>`
      : "") +
    (channels.length
      ? `<p class="lock-cap">Locked channels (${channels.length})</p>
        <ul class="lock-list">${channels
          .map(
            (row) => `<li>
              <span class="lock-name">${escapeHtml(row.name || "Channel")}</span>
              <span class="lock-meta">${escapeHtml(row.group || "locked on its own")}</span>
              <button class="ghost lock-open" type="button" data-unlock-channel="${encodeURIComponent(row.url)}" aria-label="Unlock ${escapeHtml(row.name || "that channel")}">Unlock</button>
            </li>`
          )
          .join("")}</ul>`
      : "");
  lockAll.hidden = parts.total === 0;
  lockBackdrop.hidden = false;
  lockClose.focus();
}

function closeLocks() {
  lockBackdrop.hidden = true;
}

async function openLocks() {
  // A locked name is the thing the PIN hides, so the panel opens behind it.
  if (lockedCount() && !lockPin) {
    openPinDialog("review", null);
    return;
  }
  renderLocks();
}

/* Locking is one click once a PIN exists; the first lock without one is where
   the PIN gets chosen, and that is the only time locking asks for anything. */
function startLockChannel(row) {
  if (!state.pinSet) {
    openPinDialog("lockchannel", { ...row });
    return;
  }
  void lockNow("lockchannel", { ...row });
}

function startLockList(row) {
  if (!state.pinSet) {
    openPinDialog("lock", row);
    return;
  }
  void lockNow("lock", row);
}

async function lockNow(action, row) {
  const lockingList = action === "lock";
  const label = row.name || row.url;
  try {
    const response = await fetch(
      lockingList ? `/api/channels/lists/${row.id}/lock` : "/api/channels/locks",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          lockingList
            ? { pin: "" }
            : {
                url: row.url,
                name: row.name || "",
                group: row.group || (row.groups || [])[0] || "",
                pin: "",
              }
        ),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "That could not be locked.");
    state.pinSet = true;
    lockedAnswers.clear();
    await fetchChannelLists();
    await fetchFavorites();
    renderChannels();
    flash(`“${label}” is locked.`, false);
    if (lockingList) forgetLockedList(row.url);
    else if (state.playing && state.playing.path === row.url) stopStream();
  } catch (err) {
    flash(err.message || "That could not be locked.", true);
  }
}

async function afterLockChange(message) {
  lockedAnswers.clear();
  await fetchChannelLists();
  await fetchFavorites();
  renderChannels();
  renderLocks();
  flash(message, false);
}

lockBody.addEventListener("click", async (event) => {
  const one = event.target.closest("[data-unlock-list]");
  const channel = event.target.closest("[data-unlock-channel]");
  if (!one && !channel) return;
  const response = await fetch(
    one
      ? `/api/channels/lists/${one.dataset.unlockList}/unlock`
      : "/api/channels/locks/remove",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        one ? { pin: lockPin } : { url: decodeURIComponent(channel.dataset.unlockChannel), pin: lockPin }
      ),
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    lockNote.textContent = data.detail || "That lock could not be opened.";
    return;
  }
  await afterLockChange("That lock is open.");
});

lockAll.addEventListener("click", async () => {
  const response = await fetch("/api/channels/lists/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: lockPin }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    lockNote.textContent = data.detail || "That lock could not be opened.";
    return;
  }
  await afterLockChange("Everything locked is open again.");
});

lockClose.addEventListener("click", closeLocks);
lockBackdrop.addEventListener("click", (event) => {
  if (event.target === lockBackdrop) closeLocks();
});

/* Locking the list you are watching empties the grid: the relay refuses the
   list from the next segment on, so nothing of it stays on screen. */
function forgetLockedList(url) {
  if (state.channelUrl !== url) return;
  state.channels = [];
  state.channelUrl = "";
  state.channelFilter = "";
  state.channelGroup = "";
  state.channelAllLists = false;
  state.channelFound = [];
  state.channelFoundTotal = 0;
  state.channelIndex = null;
  channelsFilter.value = "";
  channelsHeading.textContent = "Channels";
  channelsNote.textContent = "That list is locked. Unlock it with your PIN to see its channels again.";
  channelsSave.disabled = true;
  channelsCheck.disabled = true;
  paintChannelGroups();
  paintChannelScope();
  renderChannels();
  renderFavorites();
}

async function submitPin() {
  const entry = pinPending;
  if (!entry) return;
  const pin = pinInput.value.replace(/\D/g, "").slice(0, 4);
  const changing = entry.action === "change";
  const setting = entry.action === "set";
  const nextPin = pinNew.value.replace(/\D/g, "").slice(0, 4);
  if (entry.action === "reset") {
    pinGo.disabled = true;
    try {
      const response = await fetch("/api/channels/pin/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "That did not work.");
      lockPin = "";
      closePinDialog();
      state.pinSet = false;
      lockedAnswers.clear();
      await fetchChannelLists();
      await fetchFavorites();
      renderChannels();
      flash("The PIN is cleared and everything locked is open. Set a new PIN whenever you want.", false);
    } catch (err) {
      pinNote.textContent = err.message || "That did not work.";
    } finally {
      pinGo.disabled = false;
    }
    return;
  }
  if (pin.length !== 4) {
    pinNote.textContent = "A PIN is four digits.";
    pinInput.focus();
    return;
  }
  if (changing && nextPin.length !== 4) {
    pinNote.textContent = "The new PIN is four digits too.";
    pinNew.focus();
    return;
  }
  if (entry.action === "review") {
    pinGo.disabled = true;
    try {
      const response = await fetch("/api/channels/lists/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "That PIN is not right.");
      lockPin = pin;
      closePinDialog();
      renderLocks();
    } catch (err) {
      pinNote.textContent = err.message || "That PIN is not right.";
      pinInput.select();
    } finally {
      pinGo.disabled = false;
    }
    return;
  }
  const wasSet = state.pinSet;
  pinGo.disabled = true;
  try {
    const lockingList = entry.action === "lock";
    const lockingChannel = entry.action === "lockchannel";
    const locking = lockingList || lockingChannel;
    const response = await fetch(
      changing || setting
        ? "/api/channels/lists/pin"
        : lockingList
          ? `/api/channels/lists/${entry.row.id}/lock`
          : lockingChannel
            ? "/api/channels/locks"
            : "/api/channels/lists/unlock",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          changing || setting
            ? { current: changing ? pin : "", next: changing ? nextPin : pin }
            : lockingChannel
              ? {
                  url: entry.row.url,
                  name: entry.row.name || "",
                  group: entry.row.group || (entry.row.groups || [])[0] || "",
                  pin,
                }
              : { pin }
        ),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "That did not work.");
    closePinDialog();
    state.pinSet = true;
    lockedAnswers.clear();
    if (changing) {
      lockPin = "";
      await fetchChannelLists();
      flash("Your PIN is changed. Use the new digits from now on.", false);
      return;
    }
    if (setting) {
      await fetchChannelLists();
      flash("Your PIN is set. A padlock now locks in one click.", false);
      return;
    }
    await fetchChannelLists();
    await fetchFavorites();
    renderChannels();
    if (lockingChannel) {
      flash(
        `“${entry.row.name}” is locked.${wasSet ? "" : " Remember the PIN you just chose — it is only asked to open something."}`,
        false
      );
      if (state.playing && state.playing.path === entry.row.url) stopStream();
    } else if (lockingList) {
      flash(
        `“${entry.row.name}” is locked.${wasSet ? "" : " Remember the PIN you just chose — it is only asked to open something."}`,
        false
      );
      forgetLockedList(entry.row.url);
    } else {
      flash("Everything locked is open again.", false);
      paintChannelScope();
    }
  } catch (err) {
    pinNote.textContent = err.message || "That did not work.";
    pinInput.select();
  } finally {
    pinGo.disabled = false;
  }
}

pinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitPin();
});
pinCancel.addEventListener("click", closePinDialog);
channelsPin.addEventListener("click", () => openPinDialog(state.pinSet ? "change" : "set", null));
channelsPinForget.addEventListener("click", () => openPinDialog("reset", null));
pinInput.addEventListener("input", () => {
  pinInput.value = pinInput.value.replace(/\D/g, "").slice(0, 4);
});
pinBackdrop.addEventListener("click", (event) => {
  if (event.target === pinBackdrop) closePinDialog();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!pinBackdrop.hidden) closePinDialog();
  else if (!lockBackdrop.hidden) closeLocks();
});

/* A star on every card: it keeps the channel in My channels, or takes it out. */
function starButton(url, on, name) {
  const label = on ? `Remove ${name} from My channels` : `Keep ${name} in My channels`;
  return `<button class="ch-star${on ? " is-on" : ""}" type="button" data-star="${encodeURIComponent(url)}" aria-pressed="${on}" title="${on ? "Remove from My channels" : "Keep in My channels"}" aria-label="${escapeHtml(label)}">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.2 1 6-5.2-2.8-5.2 2.8 1-6L3.5 9.8l5.9-.8z" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
        </button>`;
}

function favoriteChannel(row) {
  return {
    url: row.url,
    name: row.name,
    groups: row.group ? [row.group] : [],
    logo: row.logo || "",
    h: row.h || "",
  };
}

/* My channels: the same cards when browsing, editable rows while editing.
   It belongs to the Favourites view, so it is only drawn while that is chosen. */
function renderFavorites() {
  // A channel kept from a locked list leaves My channels with it, and comes back
  // when the list is unlocked: a card that can only be refused is not a card.
  const visible = state.favorites.filter((row) => !row.locked);
  const lockedKept = state.favorites.length - visible.length;
  const count = visible.length;
  // The row stays while anything is kept, even if a lock is hiding all of it:
  // the note then says how many are locked rather than the row vanishing.
  channelsFavs.hidden =
    !state.channelFavOnly || state.favorites.length === 0 || searchAllActive();
  // Hidden during a search, but still drawn: the row comes back exactly as it was.
  if (!state.favorites.length || !state.channelFavOnly) {
    channelsFavList.innerHTML = "";
    channelsFavsNote.textContent = "";
    return;
  }
  const query = state.channelFilter.trim().toLowerCase();
  const shown = visible.filter(
    (row) =>
      !query ||
      row.name.toLowerCase().includes(query) ||
      (row.group || "").toLowerCase().includes(query)
  );
  channelsFavsEdit.textContent = state.favEditing ? "Done" : "Edit";
  channelsFavsEdit.setAttribute("aria-pressed", String(state.favEditing));
  channelsFavsUnlock.hidden = lockedKept === 0;
  channelsFavsUnlock.textContent = `Locked (${lockedKept})`;
  channelsFavsNote.textContent = state.favEditing
    ? "Your name, your order — the stream and the list stay as they are."
    : `${shown.length === count ? count : `${shown.length} of ${count}`} kept${
        lockedKept ? ` · ${lockedKept} locked` : ""
      } · they stay when you load a list again`;
  if (state.favEditing) {
    channelsFavList.className = "ch-fav-list is-editing";
    channelsFavList.innerHTML = shown
      .map(
        (row, index) => `
      <li class="ch-fav-row">
        <span class="ch-fav-order">
          <button class="ch-fav-move" type="button" data-move="up" data-id="${row.id}" aria-label="Move ${escapeHtml(row.name)} up"${index === 0 ? " disabled" : ""}>↑</button>
          <button class="ch-fav-move" type="button" data-move="down" data-id="${row.id}" aria-label="Move ${escapeHtml(row.name)} down"${index === shown.length - 1 ? " disabled" : ""}>↓</button>
        </span>
        ${
          row.logo
            ? `<img class="ch-logo" src="${escapeHtml(row.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.removeAttribute('src')">`
            : '<span class="ch-logo" aria-hidden="true"></span>'
        }
        <input class="ch-fav-name" type="text" maxlength="80" value="${escapeHtml(row.name)}" data-id="${row.id}" aria-label="Your name for ${escapeHtml(row.name)}">
        <span class="ch-fav-group">${escapeHtml(row.group || "Favourite")}</span>
        <button class="ch-fav-remove" type="button" data-id="${row.id}" aria-label="Remove ${escapeHtml(row.name)} from My channels">×</button>
      </li>`
      )
      .join("");
    return;
  }
  channelsFavList.className = "ch-fav-list";
  channelsFavList.innerHTML = shown
    .map(
      (row) => `
      <li class="ch-card">
        <button class="ch-row" type="button" data-url="${encodeURIComponent(row.url)}" aria-label="Play ${escapeHtml(row.name)}">
          ${
            row.logo
              ? `<img class="ch-logo" src="${escapeHtml(row.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.removeAttribute('src')">`
              : '<span class="ch-logo" aria-hidden="true"></span>'
          }
          <span class="ch-lines">
            <span class="ch-name">${escapeHtml(row.name)}</span>
            <span class="ch-group">${escapeHtml(row.group || "Favourite")}</span>
          </span>
        </button>
        ${starButton(row.url, true, row.name)}
        <button class="ch-fav-lock" type="button" data-lock-url="${encodeURIComponent(row.url)}" title="Lock this channel" aria-label="Lock ${escapeHtml(row.name)} behind your PIN">${LOCK_ICON}</button>
      </li>`
    )
    .join("");
}

async function fetchFavorites() {
  try {
    const response = await fetch("/api/channels/favorites");
    const data = await response.json().catch(() => ({}));
    state.favorites = Array.isArray(data.favorites) ? data.favorites : [];
  } catch (err) {
    /* keep whatever this session already knows */
  }
  renderFavorites();
  paintChannelGroups();
  renderChannels();
}

async function toggleFavorite(channel) {
  const kept = favoriteFor(channel.url);
  try {
    const response = kept
      ? await fetch(`/api/channels/favorites/${kept.id}`, { method: "DELETE" })
      : await fetch("/api/channels/favorites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: channel.url,
            name: favoriteLabel(channel),
            group: (channel.groups || [])[0] || "",
            logo: channel.logo || "",
            h: channel.h || "",
          }),
        });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not change My channels.");
    state.favorites = Array.isArray(data.favorites) ? data.favorites : state.favorites;
  } catch (err) {
    flash(err.message || "Could not change My channels.");
    return;
  }
  renderFavorites();
  paintChannelGroups();
  renderChannels();
}

async function removeFavorite(id) {
  try {
    const response = await fetch(`/api/channels/favorites/${id}`, { method: "DELETE" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not remove that channel.");
    state.favorites = Array.isArray(data.favorites) ? data.favorites : [];
  } catch (err) {
    flash(err.message || "Could not remove that channel.");
    return;
  }
  renderFavorites();
  paintChannelGroups();
  renderChannels();
}

/* Renaming writes the label and nothing else: the address, the headers and the
   list it came from are never part of this request. */
async function renameFavorite(id, value) {
  const name = value.trim();
  const row = state.favorites.find((item) => item.id === id);
  if (!row) return;
  if (!name || name === row.name) {
    renderFavorites();
    return;
  }
  try {
    const response = await fetch(`/api/channels/favorites/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not rename that channel.");
    state.favorites = Array.isArray(data.favorites) ? data.favorites : state.favorites;
  } catch (err) {
    flash(err.message || "Could not rename that channel.");
  }
  renderFavorites();
  paintChannelGroups();
  renderChannels();
}

async function moveFavorite(id, delta) {
  const from = state.favorites.findIndex((row) => row.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= state.favorites.length) return;
  const next = state.favorites.slice();
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  state.favorites = next;
  renderFavorites();
  try {
    const response = await fetch("/api/channels/favorites/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: next.map((item) => item.id) }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && Array.isArray(data.favorites)) state.favorites = data.favorites;
  } catch (err) {
    /* the order holds for this session; the next move tries again */
  }
  renderFavorites();
}

/* The Channels tab reopens on the list used last, read once rather than on every visit. */
function loadSavedChannels() {
  fetchChannelLists();
  fetchFavorites();
  const url = savedChannelUrl();
  if (state.channels.length || state.channelLoading || !url) {
    renderChannels();
    return;
  }
  channelsUrl.value = url;
  state.channelLoading = true;
  loadChannels(url).finally(() => {
    state.channelLoading = false;
  });
}

channelsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const url = channelsUrl.value.trim();
  if (url) loadChannels(url);
});

/* A feed that answers only to a request with a key. The headers are kept by the
   server, in feed_headers.json, and never handed back to the page: what comes
   back is the names that are set, so the token has no reason to sit in the DOM
   after the card closes. */

let headerFeedUrl = "";

function closeHeaders() {
  headerBackdrop.hidden = true;
  headerText.value = "";
  headerSaved.textContent = "";
  headerFeedUrl = "";
}

async function openHeaders() {
  const url = channelsUrl.value.trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    channelsNote.textContent = "Paste the feed's address first, then press Feed headers.";
    channelsUrl.focus();
    return;
  }
  headerFeedUrl = url;
  headerText.value = "";
  headerNote.textContent =
    "Sent with this feed's request, one per line as Name: value — Authorization: Bearer … or X-Api-Key: …. Linkgo keeps them on this Mac and never shows the values again.";
  headerSaved.textContent = "";
  headerBackdrop.hidden = false;
  headerText.focus();
  try {
    const response = await fetch(`/api/channels/feed-headers?u=${encodeURIComponent(url)}`);
    const data = await response.json().catch(() => ({}));
    const names = Array.isArray(data.names) ? data.names : [];
    if (data.key && names.length) {
      headerSaved.textContent = `Set for ${data.key}: ${names.join(", ")}. Saving replaces them.`;
    }
  } catch (err) {
    /* the card still works without knowing what is already set */
  }
}

async function saveHeaderChange(url, text, removing) {
  headerGo.disabled = true;
  headerRemove.disabled = true;
  try {
    const response = await fetch(
      removing ? "/api/channels/feed-headers/remove" : "/api/channels/feed-headers",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(removing ? { url } : { url, text }),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "That did not work.");
    closeHeaders();
    channelsNote.textContent = removing
      ? "Headers removed. Reading the feed again…"
      : `Headers saved (${(data.names || []).join(", ")}). Reading the feed again…`;
    if (channelsUrl.value.trim() === url) loadChannels(url);
  } catch (err) {
    headerSaved.textContent = err.message || "That did not work.";
  } finally {
    headerGo.disabled = false;
    headerRemove.disabled = false;
  }
}

channelsHeaders.addEventListener("click", openHeaders);
headerCancel.addEventListener("click", closeHeaders);
headerBackdrop.addEventListener("click", (event) => {
  if (event.target === headerBackdrop) closeHeaders();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !headerBackdrop.hidden) closeHeaders();
});

headerForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!headerFeedUrl) return;
  const text = headerText.value.trim();
  if (!text) {
    headerSaved.textContent = "Write at least one header, or press Remove.";
    headerText.focus();
    return;
  }
  saveHeaderChange(headerFeedUrl, text, false);
});

headerRemove.addEventListener("click", () => {
  if (!headerFeedUrl) return;
  saveHeaderChange(headerFeedUrl, "", true);
});



channelsGroups.addEventListener("click", (event) => {
  const row = event.target.closest(".ch-group-row");
  if (!row) return;
  if (row.dataset.more) {
    state.channelGroupsExpanded = true;
    paintChannelGroups();
    return;
  }
  state.channelFavOnly = row.dataset.fav === "1";
  state.channelGroup = state.channelFavOnly ? "" : decodeURIComponent(row.dataset.group || "");
  // The rail filters the loaded list, so picking a row ends an all-lists search.
  if (state.channelAllLists) {
    state.channelAllLists = false;
    state.channelFound = [];
    state.channelFoundTotal = 0;
    paintChannelScope();
  }
  paintChannelGroups();
  renderFavorites();
  renderChannels();
});

channelsCheck.addEventListener("click", checkChannels);

channelsHide.addEventListener("change", () => {
  state.channelHideDead = channelsHide.checked;
  renderChannels();
});

channelsFavsEdit.addEventListener("click", () => {
  state.favEditing = !state.favEditing;
  renderFavorites();
});

channelsFavsUnlock.addEventListener("click", openLocks);

channelsFavList.addEventListener("click", (event) => {
  const star = event.target.closest(".ch-star");
  if (star) {
    const url = decodeURIComponent(star.dataset.star);
    const row = state.favorites.find((item) => item.url === url);
    if (row) removeFavorite(row.id);
    return;
  }
  const padlock = event.target.closest(".ch-fav-lock");
  if (padlock) {
    const url = decodeURIComponent(padlock.dataset.lockUrl);
    const row = state.favorites.find((item) => item.url === url);
    if (row) startLockChannel(favoriteChannel(row));
    return;
  }
  const move = event.target.closest(".ch-fav-move");
  if (move) {
    moveFavorite(move.dataset.id, move.dataset.move === "up" ? -1 : 1);
    return;
  }
  const drop = event.target.closest(".ch-fav-remove");
  if (drop) {
    removeFavorite(drop.dataset.id);
    return;
  }
  const play = event.target.closest(".ch-row");
  if (!play) return;
  const url = decodeURIComponent(play.dataset.url);
  const row = state.favorites.find((item) => item.url === url);
  if (row) playChannel(favoriteChannel(row));
});

channelsFavList.addEventListener("change", (event) => {
  const input = event.target.closest(".ch-fav-name");
  if (input) renameFavorite(input.dataset.id, input.value);
});

channelsFavList.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const input = event.target.closest(".ch-fav-name");
  if (!input) return;
  event.preventDefault();
  input.blur();
});

channelsList.addEventListener("click", (event) => {
  const padlock = event.target.closest(".ch-card-lock");
  if (padlock) {
    const url = decodeURIComponent(padlock.dataset.lockUrl);
    const channel = channelByUrl(url);
    if (channel) startLockChannel({ ...channel, name: favoriteLabel(channel) });
    return;
  }
  const star = event.target.closest(".ch-star");
  if (star) {
    const url = decodeURIComponent(star.dataset.star);
    const channel = state.channels.find((entry) => entry.url === url);
    if (channel) toggleFavorite(channel);
    return;
  }
  const button = event.target.closest(".ch-row");
  if (!button) return;
  const url = decodeURIComponent(button.dataset.url);
  const channel = channelByUrl(url);
  if (channel) playChannel({ ...channel, name: favoriteLabel(channel) });
});

/* Arrows move between cards: left and right in the order they are drawn, up and
   down to the card above or below in the same column. Enter plays as usual. */
channelsList.addEventListener("keydown", (event) => {
  const row = event.target.closest(".ch-row");
  if (!row || !event.key.startsWith("Arrow")) return;
  const rows = Array.from(channelsList.querySelectorAll(".ch-row"));
  const index = rows.indexOf(row);
  if (index < 0) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    // While a channel plays, left and right change it; up and down still browse.
    if (state.playing && state.playing.streaming) {
      event.preventDefault();
      event.stopPropagation();
      stepChannel(event.key === "ArrowRight" ? 1 : -1);
      return;
    }
    const next = rows[index + (event.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
    return;
  }
  // Measured on the page rather than offsetTop: a card is positioned, so every
  // row inside it reports the same offset and no card would ever be "below".
  const down = event.key === "ArrowDown";
  const box = row.getBoundingClientRect();
  const beyond = rows.filter((card) => {
    if (card === row) return false;
    const other = card.getBoundingClientRect();
    return down ? other.top > box.top + 1 : other.top < box.top - 1;
  });
  if (!beyond.length) return;
  const gap = (card) => Math.abs(card.getBoundingClientRect().top - box.top);
  const nearest = Math.min(...beyond.map(gap));
  const band = beyond.filter((card) => gap(card) === nearest);
  const next = band.reduce((best, card) =>
    Math.abs(card.getBoundingClientRect().left - box.left) <
    Math.abs(best.getBoundingClientRect().left - box.left)
      ? card
      : best
  );
  event.preventDefault();
  event.stopPropagation();
  next.focus();
});

channelsScope.addEventListener("click", () => {
  state.channelAllLists = !state.channelAllLists;
  state.channelFound = [];
  state.channelFoundTotal = 0;
  state.channelIndex = null;
  paintChannelScope();
  if (!state.channelAllLists) {
    renderChannels();
    renderFavorites();
    return;
  }
  // Hide My channels before the lists are read, so the two never share the screen.
  renderChannels();
  if (state.channelAllLists) runAllListSearch();
});

channelsFilter.addEventListener("input", () => {
  state.channelFilter = channelsFilter.value;
  if (state.channelAllLists) {
    renderChannels();
    renderFavorites();
    clearTimeout(channelSearchTimer);
    channelSearchTimer = setTimeout(runAllListSearch, 220);
    return;
  }
  renderChannels();
  renderFavorites();
});

channelsSaved.addEventListener("click", async (event) => {
  const lock = event.target.closest(".ch-saved-lock");
  if (lock) {
    const row = state.channelLists.find((entry) => entry.id === lock.dataset.lock);
    if (row) startLockList(row);
    return;
  }
  if (event.target.closest(".ch-saved-unlock")) {
    openLocks();
    return;
  }
  const drop = event.target.closest(".ch-saved-remove");
  if (drop) {
    try {
      const response = await fetch(`/api/channels/lists/${drop.dataset.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not remove that list.");
      state.channelLists = state.channelLists.filter((row) => row.id !== drop.dataset.id);
      paintChannelLists();
    } catch (err) {
      flash(err.message || "Could not remove that list.");
    }
    return;
  }
  const open = event.target.closest(".ch-saved-open");
  if (!open) return;
  const url = decodeURIComponent(open.dataset.url);
  const row = state.channelLists.find((entry) => entry.url === url);
  channelsUrl.value = url;
  channelsName.value = row ? row.name : channelNameFromUrl(url);
  loadChannels(url);
});

channelsSave.addEventListener("click", async () => {
  const url = channelsUrl.value.trim();
  if (!url) {
    channelsNote.textContent = "Load a playlist first, then give it a name and save it.";
    return;
  }
  const name = channelsName.value.trim() || channelNameFromUrl(url);
  channelsSave.disabled = true;
  try {
    const response = await fetch("/api/channels/lists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, url }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not save that list.");
    state.channelLists = state.channelLists
      .filter((row) => row.url !== url)
      .concat(data.list)
      .sort((a, b) => a.name.localeCompare(b.name));
    channelsName.value = data.list.name;
    paintChannelLists();
    flash(`Saved “${data.list.name}”. It stays in this tab for next time.`, false);
  } catch (err) {
    flash(err.message || "Could not save that list.");
  } finally {
    channelsSave.disabled = false;
  }
});

/* The clip floats in the top corner. Its grip moves it anywhere, and a
   double-click on the grip puts it back in the corner. */
let videoDrag = null;

function clampVideoSpot(left, top) {
  const rect = videoSurface.getBoundingClientRect();
  const width = rect.width || 360;
  const height = rect.height || 240;
  return {
    left: Math.min(Math.max(8, left), Math.max(8, window.innerWidth - width - 8)),
    top: Math.min(Math.max(8, top), Math.max(8, window.innerHeight - height - 8)),
  };
}

function moveVideoSurface(left, top) {
  const spot = clampVideoSpot(left, top);
  videoSurface.style.left = `${spot.left}px`;
  videoSurface.style.top = `${spot.top}px`;
}

function startVideoDrag() {
  const rect = videoSurface.getBoundingClientRect();
  videoSurface.style.left = `${Math.round(rect.left)}px`;
  videoSurface.style.top = `${Math.round(rect.top)}px`;
  videoSurface.style.right = "auto";
}

function resetVideoSpot() {
  videoSurface.style.left = "";
  videoSurface.style.top = "";
  videoSurface.style.right = "";
}

videoGrip.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  startVideoDrag();
  const rect = videoSurface.getBoundingClientRect();
  videoDrag = {
    dx: event.clientX - rect.left,
    dy: event.clientY - rect.top,
    pointerId: event.pointerId,
  };
  try {
    videoGrip.setPointerCapture(event.pointerId);
  } catch (err) {
    /* a pointer the browser no longer tracks: the drag still follows moves */
  }
  videoSurface.classList.add("is-dragging");
  event.preventDefault();
});

videoGrip.addEventListener("pointermove", (event) => {
  if (!videoDrag || event.pointerId !== videoDrag.pointerId) return;
  moveVideoSurface(event.clientX - videoDrag.dx, event.clientY - videoDrag.dy);
});

function endVideoDrag(event) {
  if (!videoDrag || event.pointerId !== videoDrag.pointerId) return;
  videoDrag = null;
  videoSurface.classList.remove("is-dragging");
  try {
    if (videoGrip.hasPointerCapture(event.pointerId)) {
      videoGrip.releasePointerCapture(event.pointerId);
    }
  } catch (err) {
    /* already released */
  }
}

videoGrip.addEventListener("pointerup", endVideoDrag);
videoGrip.addEventListener("pointercancel", endVideoDrag);
videoGrip.addEventListener("dblclick", resetVideoSpot);

/* a narrower window must not leave the clip off the edge */
window.addEventListener("resize", () => {
  if (!videoSurface.style.left) return;
  moveVideoSurface(parseFloat(videoSurface.style.left), parseFloat(videoSurface.style.top));
});

/* The system picture-in-picture window already shows the clip and carries its
   own close button, so the big panel steps aside while the clip is in there and
   comes back if that little window is closed. */
function paintPipButton() {
  const poppedOut = inPictureInPicture();
  const label = poppedOut ? "Close picture in picture" : "Picture in picture";
  videoPipButton.setAttribute("aria-label", label);
  videoPipButton.title = label;
}

videoEl.addEventListener("enterpictureinpicture", () => {
  videoSurface.hidden = true;
  document.body.classList.remove("video-open");
  paintPipButton();
});

videoEl.addEventListener("leavepictureinpicture", () => {
  paintPipButton();
  if (!state.playing || state.playing.kind !== "video") return;
  if (!videoEl.getAttribute("src")) return;
  videoSurface.hidden = false;
  document.body.classList.add("video-open");
});

/* Safari never implemented document.pictureInPictureEnabled — it exposes the
   older webkit presentation-mode pair instead, which is the only way iOS offers
   picture in picture at all. Without this the button stayed hidden on a phone
   and a clip could not survive the screen locking. */
const pipSupported = Boolean(
  document.pictureInPictureEnabled ||
    (typeof videoEl.webkitSupportsPresentationMode === "function" &&
      videoEl.webkitSupportsPresentationMode("picture-in-picture"))
);

function inPictureInPicture() {
  return document.pictureInPictureElement === videoEl || videoEl.webkitPresentationMode === "picture-in-picture";
}

/* No button at all in a browser that cannot do it. */
if (pipSupported) videoPipButton.hidden = false;

videoEl.addEventListener("webkitpresentationmodechanged", () => {
  paintPipButton();
  const poppedOut = inPictureInPicture();
  if (poppedOut) {
    videoSurface.hidden = true;
    document.body.classList.remove("video-open");
    return;
  }
  if (!state.playing || state.playing.kind !== "video") return;
  if (!videoEl.getAttribute("src")) return;
  videoSurface.hidden = false;
  document.body.classList.add("video-open");
});

videoPipButton.addEventListener("click", async () => {
  try {
    if (inPictureInPicture()) {
      if (document.exitPictureInPicture) await document.exitPictureInPicture();
      else videoEl.webkitSetPresentationMode("inline");
    } else if (videoEl.requestPictureInPicture) {
      await videoEl.requestPictureInPicture();
    } else {
      videoEl.webkitSetPresentationMode("picture-in-picture");
    }
  } catch (err) {
    flash("That clip could not pop out into picture in picture.");
  }
  paintPipButton();
});

window.addEventListener("focus", loadLibrary);

/* Another Linkgo window can star or rename a channel while this one is behind it.
   A window that regains focus re-reads My channels only — the playlist is not
   read again, so the grid, the group filter and the last check all stay put.
   While you are editing a name the refresh waits: it would take the field away. */
let favoritesSyncing = false;

async function syncFavoritesOnFocus() {
  if (channelsSurface.hidden || state.favEditing || favoritesSyncing) return;
  favoritesSyncing = true;
  try {
    await fetchFavorites();
  } finally {
    favoritesSyncing = false;
  }
}

window.addEventListener("focus", syncFavoritesOnFocus);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncFavoritesOnFocus();
});

/* ------------------------------------------------------------------ images */

const imagesGrid = $("images-grid");
const imagesEmpty = $("images-empty");
const imageViewer = $("image-viewer");
let imageIndex = -1;
let imageStatusTimer = null;

function imageStatus(message, isError = true) {
  const line = $("images-status");
  line.textContent = message;
  line.classList.toggle("is-error", isError);
  clearTimeout(imageStatusTimer);
  imageStatusTimer = setTimeout(() => {
    line.textContent = "";
    line.classList.remove("is-error");
  }, 6000);
}

function imageUrl(rel) {
  return `/api/image?path=${encodeURIComponent(rel)}`;
}

async function loadImages() {
  try {
    const response = await fetch("/api/images");
    if (!response.ok) return;
    const data = await response.json();
    state.images = Array.isArray(data.images) ? data.images : [];
    state.imageTotal = Number.isFinite(data.total) ? data.total : state.images.length;
    paintImages();
  } catch (err) {
    /* the server is briefly unreachable while restarting — just retry */
  }
}

function paintImages() {
  imagesGrid.replaceChildren();
  state.images.forEach((item, index) => {
    const card = document.createElement("li");
    card.className = "img-card";
    const button = document.createElement("button");
    button.className = "img-open";
    button.type = "button";
    button.dataset.index = String(index);
    button.title = item.name;
    const img = document.createElement("img");
    img.src = imageUrl(item.path);
    img.alt = item.name;
    img.loading = "lazy";
    img.decoding = "async";
    button.appendChild(img);
    card.appendChild(button);
    imagesGrid.appendChild(card);
  });
  imagesEmpty.hidden = state.images.length > 0;
  $("images-count").textContent = state.imageTotal ? String(state.imageTotal) : "";
}

function openImage(index) {
  if (!state.images.length) return;
  imageIndex = (index + state.images.length) % state.images.length;
  const item = state.images[imageIndex];
  const picture = $("image-viewer-img");
  picture.src = imageUrl(item.path);
  picture.alt = item.name;
  $("image-viewer-name").textContent = item.name;
  $("image-viewer-count").textContent = `${imageIndex + 1} of ${state.images.length}`;
  imageViewer.hidden = false;
  document.body.classList.add("viewer-open");
  $("image-viewer-close").focus({ preventScroll: true });
}

function closeImage() {
  if (imageViewer.hidden) return;
  imageViewer.hidden = true;
  $("image-viewer-img").removeAttribute("src");
  document.body.classList.remove("viewer-open");
  imageIndex = -1;
}

function stepImage(delta) {
  if (imageViewer.hidden) return;
  openImage(imageIndex + delta);
}

imagesGrid.addEventListener("click", (event) => {
  const button = event.target.closest(".img-open");
  if (button) openImage(Number(button.dataset.index));
});
$("image-viewer-prev").addEventListener("click", () => stepImage(-1));
$("image-viewer-next").addEventListener("click", () => stepImage(1));
$("image-viewer-close").addEventListener("click", closeImage);
imageViewer.addEventListener("click", (event) => {
  if (event.target === imageViewer) closeImage();
});
$("image-viewer-reveal").addEventListener("click", async () => {
  const item = state.images[imageIndex];
  if (!item) return;
  try {
    await fetch("/api/images/reveal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.path }),
    });
  } catch (err) {
    imageStatus("Could not open the images folder.");
  }
});
$("image-viewer-delete").addEventListener("click", async () => {
  const item = state.images[imageIndex];
  if (!item) return;
  if (!window.confirm(`Move “${item.name}” to the Trash?`)) return;
  const button = $("image-viewer-delete");
  button.disabled = true;
  try {
    const response = await fetch("/api/images/trash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.path }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.detail || "Could not move that picture to the Trash.");
    }
    closeImage();
    await loadImages();
    imageStatus(`Moved “${data.moved || item.name}” to the Trash.`, false);
  } catch (err) {
    imageStatus(err.message || "Could not move that picture to the Trash.");
  } finally {
    button.disabled = false;
  }
});

$("images-reveal").addEventListener("click", () => {
  fetch("/api/images/reveal", { method: "POST" }).catch(() =>
    imageStatus("Could not open the images folder.")
  );
});
document.addEventListener("keydown", (event) => {
  if (imageViewer.hidden) return;
  if (event.key === "Escape") closeImage();
  else if (event.key === "ArrowLeft") stepImage(-1);
  else if (event.key === "ArrowRight") stepImage(1);
});

/* ----------------------------------------------------------------- convert */

const CONVERT_KINDS = { audio: "Sound", video: "Video", image: "Picture" };
const CONVERT_TARGETS = {
  audio: [
    ["mp3", "MP3"],
    ["wav", "WAV"],
    ["flac", "FLAC"],
    ["m4a", "M4A"],
    ["ogg", "OGG"],
    ["opus", "OPUS"],
    ["aiff", "AIFF"],
  ],
  video: [
    ["mp4", "MP4"],
    ["webm", "WebM"],
    ["mov", "MOV"],
    ["mkv", "MKV"],
    ["avi", "AVI"],
    ["gif", "GIF (animation)"],
  ],
  image: [
    ["jpg", "JPG"],
    ["png", "PNG"],
    ["webp", "WebP"],
    ["gif", "GIF"],
    ["bmp", "BMP"],
    ["tiff", "TIFF"],
  ],
};
const CONVERT_EXT = {
  audio: ["mp3", "wav", "flac", "m4a", "ogg", "opus", "aac", "aiff", "aif", "m4b", "wma", "caf", "amr", "ape"],
  video: ["mp4", "webm", "mkv", "mov", "m4v", "avi", "flv", "ts", "3gp", "wmv", "mpg", "mpeg", "m2ts"],
  image: ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif", "bmp", "tif", "tiff"],
};
// Targets that are the same format as the source under another extension.
const CONVERT_SAME = { jpg: ["jpg", "jpeg"], tiff: ["tif", "tiff"], aiff: ["aif", "aiff"] };
// Formats saved to the folders but not listed by the library or the Images tab.
const CONVERT_UNLISTED = ["avi", "bmp", "tiff"];

const convertList = $("convert-list");
const convertEmpty = $("convert-empty");
const convertActions = $("convert-actions");
const convertDrop = $("convert-drop");
const convertPick = $("convert-pick");
const convertInput = $("convert-files");
const convertGo = $("convert-go");
const convertClear = $("convert-clear");
const convertStatus = $("convert-status");

let convertItems = [];
let convertSeq = 0;
let convertBusy = false;

function convertExt(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function convertKindOf(ext) {
  return Object.keys(CONVERT_EXT).find((kind) => CONVERT_EXT[kind].includes(ext)) || "";
}

// Formats a file can become: one list for sound and pictures, and for a video
// the video formats plus every sound format (keep the sound only).
function convertOptions(kind, ext) {
  const same = (value) => (CONVERT_SAME[value] || [value]).includes(ext);
  const rows = CONVERT_TARGETS[kind].filter(([value]) => !same(value));
  if (kind !== "video") return [{ label: "", rows }];
  return [
    { label: "Video", rows },
    { label: "Sound only", rows: CONVERT_TARGETS.audio },
  ];
}

function convertDefaultTarget(kind, ext) {
  for (const group of convertOptions(kind, ext)) {
    if (group.rows.length) return group.rows[0][0];
  }
  return "";
}

function convertAddFiles(fileList) {
  let skipped = 0;
  Array.from(fileList || []).forEach((file) => {
    const ext = convertExt(file.name);
    const kind = convertKindOf(ext);
    if (!kind) {
      skipped += 1;
      return;
    }
    convertItems.push({
      id: ++convertSeq,
      file,
      name: file.name,
      size: file.size,
      kind,
      ext,
      target: convertDefaultTarget(kind, ext),
      status: "idle",
      message: "",
      saved: null,
      jobId: null,
      token: null,
      controller: null,
      progress: null,
      speed: null,
      eta: null,
      cancelRequested: false,
    });
  });
  convertStatus.textContent = skipped
    ? `${skipped} ${skipped === 1 ? "file was" : "files were"} skipped: Linkgo converts sounds, videos and pictures.`
    : "";
  renderConvertList();
}

function convertRow(item) {
  const row = document.createElement("li");
  row.className = "convert-row";
  row.dataset.id = String(item.id);

  const info = document.createElement("div");
  info.className = "convert-info";
  const name = document.createElement("span");
  name.className = "convert-name";
  name.textContent = item.name;
  name.title = item.name;
  const meta = document.createElement("span");
  meta.className = "convert-meta";
  meta.textContent = `${CONVERT_KINDS[item.kind]} · ${watchFileSize(item.size)}`;
  info.append(name, meta);

  const label = document.createElement("label");
  label.className = "convert-to";
  const cap = document.createElement("span");
  cap.className = "convert-to-cap";
  cap.textContent = "to";
  const select = document.createElement("select");
  select.className = "convert-target";
  select.setAttribute("aria-label", `Convert ${item.name} to`);
  convertOptions(item.kind, item.ext).forEach((group) => {
    if (!group.rows.length) return;
    const parent = group.label ? document.createElement("optgroup") : select;
    if (group.label) {
      parent.label = group.label;
      select.appendChild(parent);
    }
    group.rows.forEach(([value, text]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      parent.appendChild(option);
    });
  });
  select.value = item.target;
  select.addEventListener("change", () => {
    item.target = select.value;
    if (item.status === "done" || item.status === "error" || item.status === "cancelled") {
      item.status = "idle";
      item.message = "";
      item.saved = null;
      paintConvertRow(item);
      paintConvertControls();
    }
  });
  label.append(cap, select);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "convert-remove";
  remove.textContent = "×";
  remove.title = "Remove";
  remove.setAttribute("aria-label", `Remove ${item.name}`);
  remove.addEventListener("click", () => {
    if (convertBusy || item.status === "busy") return;
    convertItems = convertItems.filter((other) => other.id !== item.id);
    row.remove();
    paintConvertControls();
  });

  const status = document.createElement("p");
  status.className = "convert-row-status";
  status.setAttribute("role", "status");
  status.hidden = true;

  // These stay in the row and are updated in place: a new button on every poll
  // would swallow a click on Cancel.
  const statusText = document.createElement("span");
  statusText.className = "convert-status-text";

  const bar = document.createElement("span");
  bar.className = "convert-bar";
  bar.setAttribute("aria-hidden", "true");
  bar.hidden = true;
  const barFill = document.createElement("span");
  barFill.className = "convert-bar-fill";
  bar.appendChild(barFill);

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "ghost convert-cancel";
  cancel.textContent = "Cancel";
  cancel.hidden = true;
  cancel.addEventListener("click", () => convertCancel(item));

  const reveal = document.createElement("button");
  reveal.type = "button";
  reveal.className = "ghost convert-reveal";
  reveal.textContent = "Show in Finder";
  reveal.hidden = true;
  reveal.addEventListener("click", () => convertReveal(item));

  status.append(statusText, bar, cancel, reveal);
  row.append(info, label, remove, status);
  paintConvertRow(item, row);
  return row;
}

function renderConvertList() {
  convertList.replaceChildren(...convertItems.map(convertRow));
  paintConvertControls();
}

// Time left: m:ss under an hour, h:mm:ss above it.
function convertEtaText(seconds) {
  const total = Math.max(1, Math.round(seconds));
  if (total < 3600) return clockText(total);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function paintConvertRow(item, row) {
  const target = row || convertList.querySelector(`.convert-row[data-id="${item.id}"]`);
  if (!target) return;
  const busy = item.status === "busy";
  target.classList.toggle("is-busy", busy);
  target.classList.toggle("is-done", item.status === "done");
  target.classList.toggle("is-error", item.status === "error");
  const select = target.querySelector(".convert-target");
  if (select) select.disabled = convertBusy || busy;
  const remove = target.querySelector(".convert-remove");
  if (remove) {
    remove.disabled = convertBusy || busy;
    remove.hidden = busy;
  }
  const status = target.querySelector(".convert-row-status");
  if (!status) return;
  const statusText = status.querySelector(".convert-status-text");
  const bar = status.querySelector(".convert-bar");
  const barFill = status.querySelector(".convert-bar-fill");
  const cancel = status.querySelector(".convert-cancel");
  const reveal = status.querySelector(".convert-reveal");
  if (!statusText || !bar || !barFill || !cancel || !reveal) return;

  const percent = typeof item.progress === "number" ? Math.min(99, Math.round(item.progress * 100)) : null;
  let text = "";
  let saved = false;
  if (busy) {
    const bits = [`Converting to ${item.target.toUpperCase()}…${percent === null ? "" : ` ${percent}%`}`];
    if (item.speed) bits.push(item.speed >= 10 ? `${Math.round(item.speed)}×` : `${item.speed.toFixed(1)}×`);
    if (percent !== null && typeof item.eta === "number" && item.eta > 0) {
      bits.push(`about ${convertEtaText(item.eta)} left`);
    }
    if (!item.cancelRequested) text = bits.join(" · ");
    else text = percent === null ? "Cancelling…" : `${bits.join(" · ")} · cancelling`;
  } else if (item.status === "done" && item.saved) {
    const where = item.saved.folder === "images" ? "~/Pictures/Linkgo" : "~/Music";
    const unlisted = CONVERT_UNLISTED.includes(convertExt(item.saved.name))
      ? " — Linkgo does not list this format; open it with another app."
      : "";
    text = `Saved as ${item.saved.name} in ${where}${unlisted}`;
    saved = true;
  } else if (item.status === "error" && item.message) {
    text = item.message;
  } else if (item.status === "cancelled") {
    text = item.message || "Cancelled.";
  }

  statusText.textContent = text;
  statusText.hidden = !text;
  status.hidden = !text && !busy;
  // Do not read every progress tick aloud; announce only the final state.
  status.setAttribute("aria-live", busy ? "off" : "polite");
  bar.hidden = !busy;
  bar.classList.toggle("is-unknown", busy && percent === null);
  barFill.style.width = busy && percent !== null ? `${Math.max(2, percent)}%` : "";
  cancel.hidden = !busy;
  cancel.disabled = Boolean(item.cancelRequested);
  cancel.textContent = item.cancelRequested ? "Cancelling…" : "Cancel";
  reveal.hidden = !saved;
}

function paintConvertControls() {
  const has = convertItems.length > 0;
  convertEmpty.hidden = has;
  convertActions.hidden = !has;
  convertClear.disabled = convertBusy;
  if (!has) {
    convertGo.disabled = true;
    convertGo.textContent = "Convert";
    return;
  }
  if (convertBusy) {
    convertGo.disabled = true;
    convertGo.textContent = "Converting…";
    return;
  }
  const waiting = convertItems.filter((item) => ["idle", "error", "cancelled"].includes(item.status)).length;
  convertGo.disabled = waiting === 0;
  convertGo.textContent = waiting === 0
    ? "All converted"
    : waiting === 1
      ? "Convert 1 file"
      : `Convert ${waiting} files`;
}

async function convertReveal(item) {
  if (!item.saved) return;
  const url = item.saved.folder === "images" ? "/api/images/reveal" : "/api/reveal";
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.saved.path }),
    });
    if (!response.ok) throw new Error("reveal failed");
  } catch (err) {
    convertStatus.textContent = "Could not open Finder.";
  }
}

function convertSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function convertToken() {
  const bytes = new Uint8Array(12);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function convertPostCancel(jobId) {
  try {
    await fetch(`/api/convert/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
  } catch (err) {
    /* the wait loop reports it if the server stays away */
  }
}

async function convertCancel(item) {
  if (item.status !== "busy" || item.cancelRequested) return;
  item.cancelRequested = true;
  paintConvertRow(item);
  if (item.jobId) {
    await convertPostCancel(item.jobId);
    return;
  }
  // Still uploading: stop the upload, and also tell the server to drop the
  // job named with the page's token in case the file already arrived.
  const token = item.token;
  if (item.controller) {
    try {
      item.controller.abort();
    } catch (err) {
      /* ignore */
    }
  }
  if (token) await convertPostCancel(token);
}

// Poll one background conversion until it ends. The server keeps the job for a
// few minutes, so a slow poll still finds the result.
async function convertWait(item) {
  let misses = 0;
  while (item.jobId) {
    await convertSleep(400);
    let response = null;
    let data = {};
    try {
      response = await fetch(`/api/convert/${encodeURIComponent(item.jobId)}`);
      data = await response.json().catch(() => ({}));
    } catch (err) {
      misses += 1;
      if (misses >= 8) {
        item.status = "error";
        item.saved = null;
        item.message = "Linkgo could not reach the server. Try again.";
        return "error";
      }
      continue;
    }
    misses = 0;
    if (response.status === 404) {
      item.status = "error";
      item.saved = null;
      item.message = "Linkgo lost track of that conversion. It may have stopped when the app restarted.";
      return "error";
    }
    if (!response.ok) {
      item.status = "error";
      item.saved = null;
      item.message = data.detail || "That file could not be converted.";
      return "error";
    }
    item.progress = typeof data.progress === "number" ? data.progress : null;
    item.speed = typeof data.speed === "number" ? data.speed : null;
    item.eta = typeof data.eta === "number" ? data.eta : null;
    if (data.status === "done") {
      const result = data.result || {};
      item.status = "done";
      item.saved = { name: result.name, path: result.path, folder: result.folder };
      item.message = "";
      return "done";
    }
    if (data.status === "error") {
      item.status = "error";
      item.saved = null;
      item.message = data.message || "That file could not be converted.";
      return "error";
    }
    if (data.status === "cancelled") {
      item.status = "cancelled";
      item.saved = null;
      item.message = "Cancelled.";
      return "cancelled";
    }
    paintConvertRow(item);
  }
  item.status = "error";
  item.message = "That conversion stopped.";
  return "error";
}

async function convertStart() {
  if (convertBusy) return;
  const waiting = convertItems.filter((item) => ["idle", "error", "cancelled"].includes(item.status));
  if (!waiting.length) return;
  convertBusy = true;
  convertStatus.textContent = "";
  paintConvertControls();

  let converted = 0;
  let cancelledCount = 0;
  let failed = 0;
  let musicChanged = false;
  let imagesChanged = false;
  for (const item of waiting) {
    // Files wait their turn with no bar or Cancel; only the file that is
    // actually converting shows them.
    item.status = "busy";
    item.message = "";
    item.saved = null;
    item.jobId = null;
    item.controller = null;
    item.progress = null;
    item.speed = null;
    item.eta = null;
    item.cancelRequested = false;
    item.token = null;
    paintConvertRow(item);
    try {
      const body = new FormData();
      const token = convertToken();
      item.token = token;
      body.append("file", item.file, item.name);
      body.append("target", item.target);
      body.append("token", token);
      const controller = new AbortController();
      item.controller = controller;
      let response;
      try {
        response = await fetch("/api/convert", { method: "POST", body, signal: controller.signal });
      } catch (err) {
        if (err && err.name === "AbortError") {
          item.status = "cancelled";
          item.message = "Cancelled.";
          cancelledCount += 1;
          continue;
        }
        throw err;
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "That file could not be converted.");
      if (data.cancelled) {
        item.status = "cancelled";
        item.message = "Cancelled.";
        cancelledCount += 1;
        continue;
      }
      if (!data.id) throw new Error("That file could not be converted.");
      item.jobId = data.id;
      item.controller = null;
      if (typeof data.progress === "number") item.progress = data.progress;
      if (item.cancelRequested) {
        // Cancel was pressed just as the server answered: stop the new job.
        await convertPostCancel(item.jobId);
      }
      paintConvertRow(item);
      const outcome = await convertWait(item);
      if (outcome === "done") {
        converted += 1;
        if (item.saved && item.saved.folder === "images") imagesChanged = true;
        else musicChanged = true;
      } else if (outcome === "cancelled") {
        cancelledCount += 1;
      } else {
        failed += 1;
      }
    } catch (err) {
      item.status = "error";
      item.saved = null;
      item.message = err && err.message && err.message !== "Failed to fetch"
        ? err.message
        : "Linkgo could not reach the server. Try again.";
      failed += 1;
    } finally {
      item.jobId = null;
      item.token = null;
      item.controller = null;
      item.progress = null;
      item.speed = null;
      item.eta = null;
      item.cancelRequested = false;
      paintConvertRow(item);
    }
  }

  convertBusy = false;
  // A row painted while the batch ran still has its menu and remove button
  // disabled; paint every row again now that the batch is over.
  convertItems.forEach((item) => paintConvertRow(item));
  paintConvertControls();
  if (!converted && !cancelledCount && failed) {
    convertStatus.textContent = failed === 1 ? "That file could not be converted." : "No files were converted.";
  } else {
    const bits = [];
    if (converted) bits.push(`${converted} ${converted === 1 ? "file" : "files"} converted`);
    if (cancelledCount) bits.push(`${cancelledCount} cancelled`);
    if (failed) bits.push(`${failed} failed`);
    convertStatus.textContent = bits.length ? `${bits.join(", ")}.` : "";
  }
  if (musicChanged) loadLibrary();
  if (imagesChanged) loadImages();
}

convertPick.addEventListener("click", () => convertInput.click());
convertInput.addEventListener("change", () => {
  if (convertInput.files && convertInput.files.length) convertAddFiles(convertInput.files);
  convertInput.value = "";
});
convertGo.addEventListener("click", convertStart);
convertClear.addEventListener("click", () => {
  if (convertBusy) return;
  convertItems = [];
  convertList.replaceChildren();
  convertStatus.textContent = "";
  paintConvertControls();
});

function convertHasFiles(dataTransfer) {
  if (!dataTransfer || !dataTransfer.types) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

["dragenter", "dragover"].forEach((type) => {
  convertDrop.addEventListener(type, (event) => {
    if (!convertHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (!convertBusy) convertDrop.classList.add("is-over");
  });
});
convertDrop.addEventListener("dragleave", (event) => {
  if (!convertDrop.contains(event.relatedTarget)) convertDrop.classList.remove("is-over");
});
convertDrop.addEventListener("drop", (event) => {
  if (!convertHasFiles(event.dataTransfer)) return;
  event.preventDefault();
  convertDrop.classList.remove("is-over");
  if (event.dataTransfer.files.length) convertAddFiles(event.dataTransfer.files);
});

// A file dropped beside the box on this tab still converts, and a miss never
// makes the browser open the file over the page.
window.addEventListener("dragover", (event) => {
  if (convertSurface.hidden) return;
  if (convertHasFiles(event.dataTransfer)) event.preventDefault();
});
window.addEventListener("drop", (event) => {
  if (convertSurface.hidden) return;
  if (!convertHasFiles(event.dataTransfer)) return;
  event.preventDefault();
  if (event.target.closest && event.target.closest("#convert-drop")) return;
  if (event.dataTransfer.files.length) convertAddFiles(event.dataTransfer.files);
});

paintConvertControls();

/* -------------------------------------------------------------------- boot */

/* The tab row sticks under the masthead, so it stays put while the page scrolls.
   The masthead can wrap on a narrow window, so its real height is measured. */
function paintMastheadHeight() {
  const masthead = document.querySelector(".masthead");
  if (!masthead) return;
  document.documentElement.style.setProperty(
    "--masthead-h",
    `${Math.round(masthead.getBoundingClientRect().height)}px`
  );
}

paintMastheadHeight();
window.addEventListener("resize", paintMastheadHeight);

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
  await loadImages();
  await pollJobs();
  pollTimer = setInterval(pollJobs, 900);
}

boot();
