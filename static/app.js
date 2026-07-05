// ============ CONTEXT MENU ============
let activeContextMenu = null;

function closeContextMenu() {
  if (activeContextMenu) {
    activeContextMenu.remove();
    activeContextMenu = null;
  }
}

function showContextMenu(e, items) {
  e.preventDefault();
  e.stopPropagation();
  closeContextMenu();

  const menu = document.createElement("div");
  menu.className = "context-menu";
  items.forEach(({ label, onClick, danger }) => {
    const btn = document.createElement("button");
    btn.className = "context-menu-item" + (danger ? " danger" : "");
    btn.textContent = label;
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeContextMenu();
      onClick();
    });
    menu.appendChild(btn);
  });

  document.body.appendChild(menu);

  const { innerWidth, innerHeight } = window;
  const rect = menu.getBoundingClientRect();
  const x = Math.min(e.clientX, innerWidth - rect.width - 8);
  const y = Math.min(e.clientY, innerHeight - rect.height - 8);
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${Math.max(8, y)}px`;

  activeContextMenu = menu;
}

document.addEventListener("click", closeContextMenu);
document.addEventListener("contextmenu", (e) => {
  if (activeContextMenu && !activeContextMenu.contains(e.target)) closeContextMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeContextMenu();
});
document.addEventListener("scroll", closeContextMenu, true);

// ============ SETUP SCREEN ============
const screenSetup = document.getElementById("screen-setup");
const screenApp = document.getElementById("screen-app");
const btnChooseFolder = document.getElementById("btn-choose-folder");
const btnChangeFolder = document.getElementById("btn-change-folder");
const setupError = document.getElementById("setup-error");
const folderPath = document.getElementById("folder-path");

async function pickFolder() {
  setupError.classList.add("hidden");
  btnChooseFolder.disabled = true;
  try {
    const res = await fetch("/api/media-dir/pick", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setupError.textContent = data.error || "Failed to select folder.";
      setupError.classList.remove("hidden");
      return;
    }
    showApp(data.path);
  } catch (e) {
    setupError.textContent = "Network error. Is the server running?";
    setupError.classList.remove("hidden");
  } finally {
    btnChooseFolder.disabled = false;
  }
}

function showApp(path) {
  folderPath.textContent = path;
  folderPath.title = path;
  screenSetup.classList.add("hidden");
  screenApp.classList.remove("hidden");
  loadLibrary();
}

btnChooseFolder.addEventListener("click", pickFolder);
btnChangeFolder.addEventListener("click", pickFolder);

async function init() {
  try {
    const res = await fetch("/api/media-dir");
    const data = await res.json();
    if (data.path) {
      showApp(data.path);
      return;
    }
  } catch (e) {}
  screenSetup.classList.remove("hidden");
}

// ============ TABS ============
const tabs = document.querySelectorAll(".tab");
const tabContents = document.querySelectorAll(".tab-content");

tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((t) => t.classList.remove("active"));
    tabContents.forEach((tc) => tc.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById(tab.dataset.tab).classList.add("active");

    if (tab.dataset.tab === "playlists-tab") renderPlaylistTabs();
  });
});

// ============ DOWNLOAD TAB ============
const urlInput = document.getElementById("url-input");
const fetchBtn = document.getElementById("fetch-btn");
const errorMsg = document.getElementById("error-msg");
const videoSection = document.getElementById("video-section");
const videoTitle = document.getElementById("video-title");
const downloadSection = document.getElementById("download-section");
const formatsContainer = document.getElementById("formats-container");
const downloadBtn = document.getElementById("download-btn");
const downloadStatus = document.getElementById("download-status");
let currentUrl = "";
let selectedFormatId = "";

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.classList.remove("hidden");
}
function hideError() {
  errorMsg.classList.add("hidden");
}
function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function getBadgeClass(f) {
  if (f.has_video && f.has_audio) return "video-audio";
  if (f.has_video) return "video-only";
  return "audio-only";
}
function getBadgeText(f) {
  if (f.has_video && f.has_audio) return "Video + Audio";
  if (f.has_video) return "Video only";
  return "Audio only";
}

async function fetchVideoInfo() {
  const url = urlInput.value.trim();
  if (!url) {
    showError("Please enter a YouTube URL.");
    return;
  }
  hideError();
  videoSection.classList.add("hidden");
  downloadSection.classList.add("hidden");
  downloadStatus.classList.add("hidden");
  fetchBtn.disabled = true;
  fetchBtn.textContent = "Loading...";
  try {
    const res = await fetch("/api/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const info = await res.json();
    if (!res.ok) {
      showError(info.error || "Failed to fetch video info.");
      return;
    }
    currentUrl = url;
    videoTitle.textContent = info.title;
    videoSection.classList.remove("hidden");

    formatsContainer.innerHTML = "";
    selectedFormatId = "";
    downloadBtn.disabled = true;
    info.formats.forEach((f, i) => {
      const div = document.createElement("div");
      div.className = "format-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "format";
      radio.value = f.format_id;
      radio.id = `format-${i}`;
      radio.addEventListener("change", () => {
        selectedFormatId = f.format_id;
        downloadBtn.disabled = false;
      });
      const label = document.createElement("label");
      label.htmlFor = `format-${i}`;
      label.textContent = f.label;
      const badge = document.createElement("span");
      badge.className = `badge ${getBadgeClass(f)}`;
      badge.textContent = getBadgeText(f);
      div.appendChild(radio);
      div.appendChild(label);
      div.appendChild(badge);
      if (f.filesize) {
        const size = document.createElement("span");
        size.className = "format-size";
        size.textContent = formatBytes(f.filesize);
        div.appendChild(size);
      }
      formatsContainer.appendChild(div);
    });
    downloadSection.classList.remove("hidden");
  } catch (err) {
    showError("Network error. Is the server running?");
  } finally {
    fetchBtn.disabled = false;
    fetchBtn.textContent = "Fetch";
  }
}

async function startDownload() {
  if (!currentUrl || !selectedFormatId) return;
  downloadBtn.disabled = true;
  downloadStatus.className = "downloading";
  downloadStatus.innerHTML = '<span class="spinner"></span>Downloading...';
  downloadStatus.classList.remove("hidden");
  try {
    const res = await fetch("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: currentUrl, format_id: selectedFormatId }),
    });
    const data = await res.json();
    if (!res.ok) {
      downloadStatus.className = "failed";
      downloadStatus.textContent = data.error || "Download failed.";
      return;
    }
    downloadStatus.className = "success";
    downloadStatus.textContent = "Added to library: " + data.filename;
    loadLibrary();
  } catch (err) {
    downloadStatus.className = "failed";
    downloadStatus.textContent = "Network error during download.";
  } finally {
    downloadBtn.disabled = false;
  }
}

fetchBtn.addEventListener("click", fetchVideoInfo);
urlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") fetchVideoInfo();
});
downloadBtn.addEventListener("click", startDownload);

// ============ PLAYER ============
const localPlayer = document.getElementById("local-player");
const nowPlaying = document.getElementById("now-playing");
const nowPlayingTitle = document.getElementById("now-playing-title");
const btnRepeat = document.getElementById("btn-repeat");
const btnShuffle = document.getElementById("btn-shuffle");

let repeatMode = "off"; // "off" | "one" | "all"
let shuffleMode = false;

// The list currently being played: either the library or a playlist.
// Each entry: { filename, displayName }
let currentQueue = [];
let currentTrackIndex = -1;

btnRepeat.addEventListener("click", () => {
  if (repeatMode === "off") {
    repeatMode = "one";
    btnRepeat.classList.add("active");
    btnRepeat.title = "Repeat one";
    btnRepeat.innerHTML = "&#128258;";
  } else if (repeatMode === "one") {
    repeatMode = "all";
    btnRepeat.title = "Repeat all";
    btnRepeat.innerHTML = "&#128257;";
  } else {
    repeatMode = "off";
    btnRepeat.classList.remove("active");
    btnRepeat.title = "Repeat off";
    btnRepeat.innerHTML = "&#128257;";
  }
});

btnShuffle.addEventListener("click", () => {
  shuffleMode = !shuffleMode;
  btnShuffle.classList.toggle("active", shuffleMode);
  btnShuffle.title = shuffleMode ? "Shuffle on" : "Shuffle off";
});

function getNextTrackIndex() {
  if (repeatMode === "one") return currentTrackIndex;
  if (shuffleMode) {
    if (currentQueue.length <= 1) return 0;
    let next;
    do {
      next = Math.floor(Math.random() * currentQueue.length);
    } while (next === currentTrackIndex);
    return next;
  }
  const next = currentTrackIndex + 1;
  if (next < currentQueue.length) return next;
  if (repeatMode === "all") return 0;
  return -1;
}

function playFromQueue(queue, index) {
  currentQueue = queue;
  currentTrackIndex = index;
  const track = currentQueue[index];
  if (!track) return;
  localPlayer.src = `/media/${encodeURIComponent(track.filename)}`;
  localPlayer.play();
  nowPlayingTitle.textContent = track.displayName;
  nowPlaying.classList.remove("hidden");
  renderLibraryList();
  renderPlaylistTracks();
}

localPlayer.addEventListener("ended", () => {
  const next = getNextTrackIndex();
  if (next >= 0) playFromQueue(currentQueue, next);
});

// ============ LIBRARY TAB ============
const sortSelect = document.getElementById("sort-select");
const playlistContainer = document.getElementById("playlist-container");

let libraryFiles = []; // [{filename, displayName, addedAt, size}]
let allPlaylists = {}; // {name: [filename, ...]}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function loadLibrary() {
  try {
    const res = await fetch(`/api/library?sort=${sortSelect.value}`);
    const data = await res.json();
    libraryFiles = data.files;
    allPlaylists = data.playlists;
    renderLibraryList();
  } catch (err) {
    playlistContainer.innerHTML =
      '<div class="playlist-empty">Failed to load library.</div>';
  }
}

sortSelect.addEventListener("change", loadLibrary);

function libraryQueue() {
  return libraryFiles.map((f) => ({
    filename: f.filename,
    displayName: f.displayName,
  }));
}

function renderLibraryList() {
  if (libraryFiles.length === 0) {
    playlistContainer.innerHTML =
      '<div class="playlist-empty">No files yet. Download some videos first!</div>';
    return;
  }
  playlistContainer.innerHTML = "";
  const queue = libraryQueue();

  libraryFiles.forEach((file, i) => {
    const isCurrent =
      currentQueue === queue ||
      (currentQueue[currentTrackIndex] &&
        currentQueue[currentTrackIndex].filename === file.filename);

    const item = document.createElement("div");
    item.className = "playlist-item" + (isCurrent ? " active" : "");

    const nameSpan = document.createElement("span");
    nameSpan.className = "playlist-name";
    nameSpan.textContent = file.displayName;
    nameSpan.title = "Click to play, right-click for options";
    nameSpan.addEventListener("click", () => playFromQueue(libraryQueue(), i));

    const sizeSpan = document.createElement("span");
    sizeSpan.className = "playlist-size";
    sizeSpan.textContent = formatSize(file.size);

    item.addEventListener("contextmenu", (e) => {
      showContextMenu(e, [
        { label: "Rename", onClick: () => startRename(item, nameSpan, file) },
        {
          label: "Delete from library",
          danger: true,
          onClick: async () => {
            if (
              !confirm(
                `Permanently delete "${file.displayName}"? This deletes the file from disk and cannot be undone.`,
              )
            )
              return;
            await fetch(
              `/api/library/files/${encodeURIComponent(file.filename)}`,
              { method: "DELETE" },
            );
            await loadLibrary();
          },
        },
      ]);
    });

    const addBtn = document.createElement("select");
    addBtn.className = "add-to-playlist-select";
    addBtn.innerHTML = '<option value="">+ Add to playlist</option>';
    Object.keys(allPlaylists).forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      addBtn.appendChild(opt);
    });
    addBtn.addEventListener("click", (e) => e.stopPropagation());
    addBtn.addEventListener("contextmenu", (e) => e.stopPropagation());
    addBtn.addEventListener("change", async () => {
      const name = addBtn.value;
      if (!name) return;
      await fetch(`/api/playlists/${encodeURIComponent(name)}/tracks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.filename }),
      });
      addBtn.value = "";
      await loadLibrary();
    });

    item.appendChild(nameSpan);
    item.appendChild(sizeSpan);
    item.appendChild(addBtn);
    playlistContainer.appendChild(item);
  });
}

function startRename(item, nameSpan, file) {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "rename-input";
  input.value = file.displayName;
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  const finish = async (save) => {
    const newName = input.value.trim();
    if (save && newName && newName !== file.displayName) {
      await fetch(`/api/library/files/${encodeURIComponent(file.filename)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: newName }),
      });
      file.displayName = newName;
    }
    renderLibraryList();
  };

  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  });
}

// ============ PLAYLISTS TAB ============
const btnNewPlaylist = document.getElementById("btn-new-playlist");
const playlistTabsEl = document.getElementById("playlist-tabs");
const playlistTracksContainer = document.getElementById(
  "playlist-tracks-container",
);
let activePlaylist = null;

btnNewPlaylist.addEventListener("click", async () => {
  const name = prompt("Playlist name:");
  if (!name) return;
  const res = await fetch("/api/playlists", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name.trim() }),
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Failed to create playlist.");
    return;
  }
  await loadLibrary();
  activePlaylist = data.name;
  renderPlaylistTabs();
});

function renderPlaylistTabs() {
  const names = Object.keys(allPlaylists);
  if (!activePlaylist || !names.includes(activePlaylist)) {
    activePlaylist = names[0] || null;
  }
  playlistTabsEl.innerHTML = "";
  if (names.length === 0) {
    playlistTabsEl.innerHTML =
      '<div class="playlist-empty">No playlists yet. Create one above.</div>';
    playlistTracksContainer.innerHTML = "";
    return;
  }
  names.forEach((name) => {
    const btn = document.createElement("button");
    btn.className = "tab playlist-tab" + (name === activePlaylist ? " active" : "");
    btn.textContent = name;
    btn.title = "Click to view, right-click to delete";
    btn.addEventListener("click", () => {
      activePlaylist = name;
      renderPlaylistTabs();
    });
    btn.addEventListener("contextmenu", (e) => {
      showContextMenu(e, [
        {
          label: "Delete playlist",
          danger: true,
          onClick: async () => {
            if (!confirm(`Delete playlist "${name}"?`)) return;
            await fetch(`/api/playlists/${encodeURIComponent(name)}`, {
              method: "DELETE",
            });
            await loadLibrary();
            renderPlaylistTabs();
          },
        },
      ]);
    });
    playlistTabsEl.appendChild(btn);
  });
  renderPlaylistTracks();
}

function playlistQueue(name) {
  const filenames = allPlaylists[name] || [];
  return filenames
    .map((fname) => libraryFiles.find((f) => f.filename === fname))
    .filter(Boolean)
    .map((f) => ({ filename: f.filename, displayName: f.displayName }));
}

function renderPlaylistTracks() {
  if (!activePlaylist) {
    playlistTracksContainer.innerHTML = "";
    return;
  }
  const queue = playlistQueue(activePlaylist);
  if (queue.length === 0) {
    playlistTracksContainer.innerHTML =
      '<div class="playlist-empty">No tracks yet. Add some from the Library tab.</div>';
    return;
  }
  playlistTracksContainer.innerHTML = "";
  queue.forEach((track, i) => {
    const isCurrent =
      currentQueue[currentTrackIndex] &&
      currentQueue[currentTrackIndex].filename === track.filename &&
      currentQueue === queue;

    const item = document.createElement("div");
    item.className = "playlist-item" + (isCurrent ? " active" : "");

    const nameSpan = document.createElement("span");
    nameSpan.className = "playlist-name";
    nameSpan.textContent = track.displayName;
    nameSpan.addEventListener("click", () =>
      playFromQueue(playlistQueue(activePlaylist), i),
    );

    const upBtn = document.createElement("button");
    upBtn.className = "queue-btn move-btn";
    upBtn.textContent = "↑";
    upBtn.disabled = i === 0;
    upBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      movePlaylistTrack(activePlaylist, i, i - 1);
    });

    const downBtn = document.createElement("button");
    downBtn.className = "queue-btn move-btn";
    downBtn.textContent = "↓";
    downBtn.disabled = i === queue.length - 1;
    downBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      movePlaylistTrack(activePlaylist, i, i + 1);
    });

    const removeBtn = document.createElement("button");
    removeBtn.className = "queue-btn";
    removeBtn.textContent = "✕";
    removeBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await fetch(
        `/api/playlists/${encodeURIComponent(activePlaylist)}/tracks/${encodeURIComponent(track.filename)}`,
        { method: "DELETE" },
      );
      await loadLibrary();
      renderPlaylistTracks();
    });

    item.appendChild(nameSpan);
    item.appendChild(upBtn);
    item.appendChild(downBtn);
    item.appendChild(removeBtn);
    playlistTracksContainer.appendChild(item);
  });
}

async function movePlaylistTrack(name, from, to) {
  const order = [...allPlaylists[name]];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  allPlaylists[name] = order;
  await fetch(`/api/playlists/${encodeURIComponent(name)}/reorder`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order }),
  });
  renderPlaylistTracks();
}

init();
