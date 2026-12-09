
(() => {
  "use strict";

  // ---------------------------------------
  // MSMI MUSIC - Main Application
  // ---------------------------------------

  const $ = (id) => document.getElementById(id);

  const audio = $("audio-player");
  const list = $("track-list");
  const empty = $("empty-state");
  const search = $("search");

  const AUDIO_EXTENSIONS = [
    "mp3", "flac", "wav", "m4a",
    "aac", "ogg", "oga", "opus"
  ];

  const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];

  const DEFAULT_CONFIG = {
    owner: "shekmohammedirfan",
    repo: "MSMIMUSIC",
    branch: "main",
    folder: "MSMI_SONG"
  };

  let config = {
    ...DEFAULT_CONFIG,
    ...(window.MSMI_CONFIG || {})
  };

  let tracks = [];
  let visibleTracks = [];
  let currentIndex = -1;
  let currentView = "all";
  let currentFilter = "all";
  let shuffle = false;
  let repeat = false;
  let scanInProgress = false;

  // ---------------------------------------
  // SAFE DOM HELPERS
  // ---------------------------------------

  function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
  }

  function setHTML(id, value) {
    const element = $(id);
    if (element) element.innerHTML = value;
  }

  function showElement(id) {
    const element = $(id);
    if (element) element.classList.remove("hidden");
  }

  function hideElement(id) {
    const element = $(id);
    if (element) element.classList.add("hidden");
  }

  function notify(message) {
    const toast = $("toast");
    if (!toast) {
      console.log("MSMI MUSIC:", message);
      return;
    }

    toast.textContent = message;
    toast.classList.add("show");

    clearTimeout(notify.timer);

    notify.timer = setTimeout(() => {
      toast.classList.remove("show");
    }, 3000);
  }

  function safeText(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return "--:--";
    }

    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);

    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function getFileName(path) {
    const name = path.split("/").pop();
    return name.replace(/\.[^.]+$/, "");
  }

  function getExtension(path) {
    return path.split(".").pop().toLowerCase();
  }

  function getFormat(path) {
    return getExtension(path).toUpperCase();
  }

  function getQuality(format) {
    if (format === "FLAC" || format === "WAV") {
      return "LOSSLESS";
    }

    if (format === "MP3") {
      return "STANDARD";
    }

    return "HIGH QUALITY";
  }

  // ---------------------------------------
  // GITHUB CONFIGURATION
  // ---------------------------------------

  function normalizeFolder(folder) {
    return String(folder || "")
      .replace(/^\/+|\/+$/g, "")
      .trim();
  }

  function rawUrl(path) {
    const safePath = path
      .split("/")
      .map(part => encodeURIComponent(part))
      .join("/");

    return (
      `https://raw.githubusercontent.com/` +
      `${encodeURIComponent(config.owner)}/` +
      `${encodeURIComponent(config.repo)}/` +
      `${encodeURIComponent(config.branch)}/` +
      safePath
    );
  }

  function getTreeApiUrl() {
    return (
      `https://api.github.com/repos/` +
      `${encodeURIComponent(config.owner)}/` +
      `${encodeURIComponent(config.repo)}/git/trees/` +
      `${encodeURIComponent(config.branch)}?recursive=1`
    );
  }

  function saveFavorites() {
    try {
      localStorage.setItem(
        "msmi-favorites",
        JSON.stringify([...favorites])
      );
    } catch (error) {
      console.warn("Could not save favorites:", error);
    }
  }

  function setConnection(online, message) {
    setText("connection-status", message);

    const status = $("connection-status");

    if (status) {
      status.style.color = online ? "#20cf80" : "#ff7777";

      const dot = status.previousElementSibling;

      if (dot) {
        dot.classList.toggle("online", online);
      }
    }
  }

  // ---------------------------------------
  // FAVORITES
  // ---------------------------------------

  let favorites = new Set();

  try {
    const storedFavorites = JSON.parse(
      localStorage.getItem("msmi-favorites") || "[]"
    );

    if (Array.isArray(storedFavorites)) {
      favorites = new Set(storedFavorites);
    }
  } catch (error) {
    console.warn("Favorites data could not be read:", error);
  }

  // ---------------------------------------
  // ALBUM COVER DETECTION
  // ---------------------------------------

  function findCover(trackPath, imagePaths) {
    const folder = trackPath.includes("/")
      ? trackPath.substring(0, trackPath.lastIndexOf("/") + 1)
      : "";

    const base = getFileName(trackPath).toLowerCase();

    const sameName = imagePaths.find(path => {
      const imageFolder = path.includes("/")
        ? path.substring(0, path.lastIndexOf("/") + 1)
        : "";

      return (
        imageFolder === folder &&
        getFileName(path).toLowerCase() === base
      );
    });

    if (sameName) return sameName;

    return imagePaths.find(path => {
      const imageFolder = path.includes("/")
        ? path.substring(0, path.lastIndexOf("/") + 1)
        : "";

      const imageName = getFileName(path).toLowerCase();

      return (
        imageFolder === folder &&
        ["cover", "folder", "album", "artwork"].includes(imageName)
      );
    }) || "";
  }

  // ---------------------------------------
  // SCAN GITHUB MUSIC LIBRARY
  // ---------------------------------------

  async function scanLibrary() {
    if (scanInProgress) return;

    scanInProgress = true;

    if (list) {
      list.innerHTML = `
        <div class="loading-state">
          <div class="loader"></div>
          <p>Scanning your GitHub music library...</p>
        </div>
      `;
    }

    hideElement("empty-state");
    setConnection(false, "CONNECTING");

    try {
      if (!config.owner || !config.repo || !config.branch) {
        throw new Error(
          "GitHub settings are incomplete. Open Settings and check your details."
        );
      }

      const apiUrl = getTreeApiUrl();

      const response = await fetch(apiUrl, {
        method: "GET",
        headers: {
          "Accept": "application/vnd.github+json"
        },
        cache: "no-store"
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error(
            "Repository or branch not found. Check GitHub username, repository and branch."
          );
        }

        if (response.status === 403) {
          throw new Error(
            "GitHub API rate limit reached. Please wait and refresh."
          );
        }

        if (response.status === 401) {
          throw new Error(
            "GitHub did not allow this request. Check repository visibility."
          );
        }

        throw new Error(
          `GitHub returned HTTP error ${response.status}.`
        );
      }

      const data = await response.json();

      if (!Array.isArray(data.tree)) {
        throw new Error(
          "GitHub returned an invalid file list."
        );
      }

      if (data.truncated) {
        notify(
          "GitHub returned a partial file list. Your repository has many files."
        );
      }

      // Only scan files inside MSMI_SONG.
      const prefix = normalizeFolder(config.folder);

      const files = data.tree.filter(item => {
        if (item.type !== "blob") return false;

        if (!prefix) return true;

        return item.path.startsWith(prefix + "/");
      });

      // Find album cover images.
      const imageFiles = files
        .map(item => item.path)
        .filter(path => IMAGE_EXTENSIONS.includes(getExtension(path)));

      // Find supported audio files.
      const foundTracks = files
        .filter(item => AUDIO_EXTENSIONS.includes(getExtension(item.path)))
        .map(item => {
          const path = item.path;
          const format = getFormat(path);

          return {
            id: path,
            path: path,
            name: getFileName(path).replace(/[_-]+/g, " "),
            format: format,
            size: item.size || 0,
            url: rawUrl(path),
            cover: findCover(path, imageFiles)
          };
        });

      tracks = foundTracks.sort((a, b) =>
        a.name.localeCompare(b.name)
      );

      setConnection(true, "GITHUB CONNECTED");

      setText(
        "sidebar-count",
        `${tracks.length} tracks available`
      );

      if (!tracks.length) {
        if (list) list.innerHTML = "";

        setText("track-count", "0");
        showElement("empty-state");

        const heading = empty?.querySelector("h3");
        const paragraph = empty?.querySelector("p");

        if (heading) heading.textContent = "No music found";

        if (paragraph) {
          paragraph.textContent =
            `No supported audio files were found inside ${prefix || "the repository"}.`;
        }

        notify(
          "No supported audio files found. Check your MSMI_SONG folder."
        );
      } else {
        renderTracks();

        notify(`Successfully loaded ${tracks.length} music files.`);
      }

    } catch (error) {
      console.error("MSMI MUSIC LIBRARY ERROR:", error);

      if (list) list.innerHTML = "";

      showElement("empty-state");
      setConnection(false, "NOT CONNECTED");

      setText("sidebar-count", "Library unavailable");
      setText("track-count", "0");

      const heading = empty?.querySelector("h3");
      const paragraph = empty?.querySelector("p");

      if (heading) heading.textContent = "Library unavailable";

      if (paragraph) {
        paragraph.textContent = error.message ||
          "Unable to connect to your GitHub music library.";
      }

      notify(error.message || "Unable to load your music library.");

    } finally {
      scanInProgress = false;
    }
  }

  // ---------------------------------------
  // FILTER AND SEARCH
  // ---------------------------------------

  function getFilteredTracks() {
    let result = [...tracks];

    if (currentView === "favorites") {
      result = result.filter(track => favorites.has(track.id));
    }

    if (currentFilter === "mp3") {
      result = result.filter(track => track.format === "MP3");
    } else if (currentFilter === "lossless") {
      result = result.filter(track =>
        ["FLAC", "WAV"].includes(track.format)
      );
    }

    const query = search ? search.value.trim().toLowerCase() : "";

    if (query) {
      result = result.filter(track =>
        track.name.toLowerCase().includes(query) ||
        track.format.toLowerCase().includes(query) ||
        track.path.toLowerCase().includes(query)
      );
    }

    return result;
  }

  // ---------------------------------------
  // RENDER MUSIC LIST
  // ---------------------------------------

  function renderTracks() {
    if (!list) {
      console.error("MSMI MUSIC: track-list element is missing.");
      return;
    }

    visibleTracks = getFilteredTracks();

    const title = $("view-title");

    if (title) {
      title.innerHTML =
        `${currentView === "favorites" ? "Favorites" : "All Tracks"} ` +
        `<span class="count" id="track-count">${visibleTracks.length}</span>`;
    }

    setText("track-count", visibleTracks.length);

    list.innerHTML = "";

    if (!visibleTracks.length) {
      showElement("empty-state");

      const heading = empty?.querySelector("h3");
      const paragraph = empty?.querySelector("p");

      if (heading) {
        heading.textContent =
          currentView === "favorites"
            ? "No favorites yet"
            : "No matching music";
      }

      if (paragraph) {
        paragraph.textContent =
          currentView === "favorites"
            ? "Tap the heart icon on a track to save it here."
            : "Try another search or filter.";
      }

      return;
    }

    hideElement("empty-state");

    visibleTracks.forEach((track, index) => {
      const playing =
        currentIndex >= 0 &&
        tracks[currentIndex]?.id === track.id;

      const favorite = favorites.has(track.id);

      const coverHTML = track.cover
        ? `
          <img
            src="${safeText(rawUrl(track.cover))}"
            alt=""
            class="track-cover"
            loading="lazy"
            onerror="this.style.display='none'"
          >
        `
        : `<div class="track-cover">♫</div>`;

      const row = document.createElement("div");

      row.className = `track-row${playing ? " playing" : ""}`;
      row.dataset.trackId = track.id;

      row.innerHTML = `
        <span class="track-number">
          ${playing && !audio.paused
            ? "♫"
            : String(index + 1).padStart(2, "0")}
        </span>

        <div class="track-title-cell">
          ${coverHTML}
          <div class="track-name">
            <strong>${safeText(track.name)}</strong>
            <small>MSMI MUSIC LIBRARY</small>
          </div>
        </div>

        <span class="format-tag">${safeText(track.format)}</span>

        <span class="quality">${getQuality(track.format)}</span>

        <button
          class="favorite-button${favorite ? " active" : ""}"
          data-favorite="${safeText(track.id)}"
          title="Favorite"
        >${favorite ? "♥" : "♡"}</button>

        <span class="track-duration">
          ${playing ? formatTime(audio.duration) : "--:--"}
        </span>
      `;

      row.addEventListener("click", event => {
        if (event.target.closest("[data-favorite]")) return;

        playTrackById(track.id);
      });

      list.appendChild(row);
    });
  }

  // ---------------------------------------
  // PLAYER FAVORITE BUTTON
  // ---------------------------------------

  function updatePlayerFavorite() {
    const track = tracks[currentIndex];
    const button = $("player-favorite");

    if (!button) return;

    if (!track) {
      button.classList.remove("active");
      button.textContent = "♡";
      return;
    }

    const active = favorites.has(track.id);

    button.classList.toggle("active", active);
    button.textContent = active ? "♥" : "♡";
  }

  // ---------------------------------------
  // PLAY A TRACK
  // ---------------------------------------

  async function playTrackById(id) {
    const index = tracks.findIndex(track => track.id === id);

    if (index === -1) {
      notify("Track not found in your library.");
      return;
    }

    currentIndex = index;

    const track = tracks[index];

    audio.src = track.url;
    audio.load();

    setText("now-title", track.name);
    setText("now-artist", `${track.format} • MSMI MUSIC`);

    const mini = $("mini-cover");

    if (mini) {
      mini.innerHTML = track.cover
        ? `<img src="${safeText(rawUrl(track.cover))}" alt="">`
        : "♫";
    }

    setText("current-time", "0:00");
    setText("duration", "0:00");

    const progress = $("progress");
    if (progress) progress.value = 0;

    updatePlayerFavorite();
    renderTracks();

    try {
      await audio.play();

      setText("play-button", "Ⅱ");
      renderTracks();

    } catch (error) {
      setText("play-button", "▶");

      console.error("MSMI MUSIC PLAYBACK ERROR:", error);

      notify(
        "Unable to play this file. Check browser audio format support and the file URL."
      );
    }
  }

  // ---------------------------------------
  // NEXT AND PREVIOUS
  // ---------------------------------------

  function playNext() {
    if (!tracks.length) return;

    let next = currentIndex + 1;

    if (shuffle && tracks.length > 1) {
      do {
        next = Math.floor(Math.random() * tracks.length);
      } while (next === currentIndex);
    } else if (next >= tracks.length) {
      next = 0;
    }

    playTrackById(tracks[next].id);
  }

  function playPrevious() {
    if (!tracks.length) return;

    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }

    let previous = currentIndex - 1;

    if (previous < 0) {
      previous = tracks.length - 1;
    }

    playTrackById(tracks[previous].id);
  }

  // ---------------------------------------
  // FAVORITE MANAGEMENT
  // ---------------------------------------

  function toggleFavorite(id) {
    if (favorites.has(id)) {
      favorites.delete(id);
      notify("Removed from favorites");
    } else {
      favorites.add(id);
      notify("Added to favorites");
    }

    saveFavorites();
    updatePlayerFavorite();
    renderTracks();
  }

  // ---------------------------------------
  // TRACK LIST EVENTS
  // ---------------------------------------

  if (list) {
    list.addEventListener("click", event => {
      const button = event.target.closest("[data-favorite]");

      if (button) {
        event.stopPropagation();
        toggleFavorite(button.dataset.favorite);
      }
    });
  }

  $("player-favorite")?.addEventListener("click", () => {
    if (currentIndex >= 0) {
      toggleFavorite(tracks[currentIndex].id);
    }
  });

  // ---------------------------------------
  // PLAY / PAUSE
  // ---------------------------------------

  $("play-button")?.addEventListener("click", async () => {
    if (currentIndex === -1) {
      if (tracks.length) {
        playTrackById(tracks[0].id);
      }
      return;
    }

    if (audio.paused) {
      try {
        await audio.play();
        setText("play-button", "Ⅱ");
      } catch (error) {
        notify("Playback could not start.");
      }
    } else {
      audio.pause();
    }
  });

  audio.addEventListener("play", () => {
    setText("play-button", "Ⅱ");
    renderTracks();
  });

  audio.addEventListener("pause", () => {
    setText("play-button", "▶");
    renderTracks();
  });

  // ---------------------------------------
  // AUDIO ENDED
  // ---------------------------------------

  audio.addEventListener("ended", () => {
    if (repeat) {
      audio.currentTime = 0;
      audio.play().catch(() => {
        notify("Unable to repeat this track.");
      });
    } else {
      playNext();
    }
  });

  // ---------------------------------------
  // AUDIO PROGRESS
  // ---------------------------------------

  audio.addEventListener("timeupdate", () => {
    if (!Number.isFinite(audio.duration)) return;

    const percentage =
      (audio.currentTime / audio.duration) * 100;

    const progress = $("progress");

    if (progress) progress.value = percentage;

    setText("current-time", formatTime(audio.currentTime));
    setText("duration", formatTime(audio.duration));
  });

  audio.addEventListener("loadedmetadata", () => {
    setText("duration", formatTime(audio.duration));
    renderTracks();
  });

  audio.addEventListener("error", () => {
    if (audio.currentSrc) {
      console.error("Audio source error:", audio.error);

      notify(
        "Audio could not be loaded. Check the file URL or supported format."
      );
    }
  });

  $("progress")?.addEventListener("input", event => {
    if (Number.isFinite(audio.duration)) {
      audio.currentTime =
        (Number(event.target.value) / 100) * audio.duration;
    }
  });

  // ---------------------------------------
  // VOLUME
  // ---------------------------------------

  audio.volume = 0.8;

  $("volume")?.addEventListener("input", event => {
    audio.volume = Number(event.target.value);
  });

  // ---------------------------------------
  // PLAYER CONTROLS
  // ---------------------------------------

  $("previous-button")?.addEventListener("click", playPrevious);
  $("next-button")?.addEventListener("click", playNext);

  $("shuffle-button")?.addEventListener("click", () => {
    shuffle = !shuffle;

    $("shuffle-button").classList.toggle("selected", shuffle);

    notify(shuffle ? "Shuffle enabled" : "Shuffle disabled");
  });

  $("repeat-button")?.addEventListener("click", () => {
    repeat = !repeat;

    $("repeat-button").classList.toggle("selected", repeat);

    notify(repeat ? "Repeat enabled" : "Repeat disabled");
  });

  // ---------------------------------------
  // SEARCH
  // ---------------------------------------

  search?.addEventListener("input", renderTracks);

  // ---------------------------------------
  // FILTER BUTTONS
  // ---------------------------------------

  document.querySelectorAll(".filter-chip").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach(item => {
        item.classList.remove("active");
      });

      button.classList.add("active");

      currentFilter = button.dataset.filter || "all";

      renderTracks();
    });
  });

  // ---------------------------------------
  // NAVIGATION
  // ---------------------------------------

  document.querySelectorAll(".nav-item").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach(item => {
        item.classList.remove("active");
      });

      button.classList.add("active");

      currentView = button.dataset.view || "all";

      renderTracks();

      $("library-section")?.scrollIntoView({
        behavior: "smooth"
      });
    });
  });

  // ---------------------------------------
  // EXPLORE AND REFRESH
  // ---------------------------------------

  $("explore-button")?.addEventListener("click", () => {
    $("library-section")?.scrollIntoView({
      behavior: "smooth"
    });
  });

  $("refresh-button")?.addEventListener("click", scanLibrary);
  $("empty-refresh")?.addEventListener("click", scanLibrary);

  // ---------------------------------------
  // SETTINGS MODAL
  // ---------------------------------------

  const modal = $("settings-modal");

  function openSettings() {
    setText("sidebar-count", $("sidebar-count")?.textContent || "");

    if ($("repo-owner")) $("repo-owner").value = config.owner;
    if ($("repo-name")) $("repo-name").value = config.repo;
    if ($("repo-branch")) $("repo-branch").value = config.branch;
    if ($("repo-folder")) $("repo-folder").value = config.folder;

    modal?.classList.remove("hidden");
  }

  $("settings-open")?.addEventListener("click", openSettings);

  $("settings-close")?.addEventListener("click", () => {
    modal?.classList.add("hidden");
  });

  modal?.addEventListener("click", event => {
    if (event.target === modal) {
      modal.classList.add("hidden");
    }
  });

  $("settings-save")?.addEventListener("click", () => {
    const owner = $("repo-owner")?.value.trim();
    const repo = $("repo-name")?.value.trim();
    const branch = $("repo-branch")?.value.trim();
    const folder = normalizeFolder($("repo-folder")?.value);

    if (!owner || !repo || !branch) {
      notify("Enter your GitHub username, repository and branch.");
      return;
    }

    config = {
      owner,
      repo,
      branch,
      folder
    };

    try {
      localStorage.setItem(
        "msmi-config",
        JSON.stringify(config)
      );
    } catch (error) {
      console.warn("Settings could not be saved:", error);
    }

    modal?.classList.add("hidden");

    scanLibrary();
  });

  // ---------------------------------------
  // RESTORE SAVED SETTINGS
  // ---------------------------------------

  try {
    const saved = JSON.parse(
      localStorage.getItem("msmi-config") || "null"
    );

    if (saved && typeof saved === "object") {
      config = {
        ...config,
        ...saved
      };
    }
  } catch (error) {
    console.warn("Saved settings could not be read:", error);
  }

  // ---------------------------------------
  // START MSMI MUSIC
  // ---------------------------------------

  setText("sidebar-count", "Connecting to library...");

  scanLibrary();

})();
