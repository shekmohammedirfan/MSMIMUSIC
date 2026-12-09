
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const audio = $("audio-player");
  const list = $("track-list");
  const empty = $("empty-state");
  const search = $("search");

  const AUDIO_EXTENSIONS = ["mp3", "flac", "wav", "m4a", "aac", "ogg", "oga", "opus"];
  const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];

  let config = { ...window.MSMI_CONFIG };
  let tracks = [];
  let visibleTracks = [];
  let currentIndex = -1;
  let currentView = "all";
  let currentFilter = "all";
  let shuffle = false;
  let repeat = false;
  let favorites = new Set(
    JSON.parse(localStorage.getItem("msmi-favorites") || "[]")
  );

  function notify(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function safeText(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "--:--";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function getFileName(path) {
    return path.split("/").pop().replace(/\.[^.]+$/, "");
  }

  function getFormat(path) {
    return path.split(".").pop().toUpperCase();
  }

  function getQuality(format) {
    if (format === "FLAC" || format === "WAV") return "LOSSLESS";
    if (format === "MP3") return "STANDARD";
    return "HIGH QUALITY";
  }

  function rawUrl(path) {
    const safePath = path.split("/").map(encodeURIComponent).join("/");
    return `https://raw.githubusercontent.com/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/${encodeURIComponent(config.branch)}/${safePath}`;
  }

  function saveFavorites() {
    localStorage.setItem("msmi-favorites", JSON.stringify([...favorites]));
  }

  function setConnection(online, message) {
    $("connection-status").textContent = message;
    $("connection-status").style.color = online ? "#20cf80" : "#ff7777";
    $("connection-status").previousElementSibling.classList.toggle("online", online);
  }

  function findCover(trackPath, imagePaths) {
    const folder = trackPath.includes("/")
      ? trackPath.substring(0, trackPath.lastIndexOf("/") + 1)
      : "";

    const base = getFileName(trackPath).toLowerCase();

    const sameName = imagePaths.find(path =>
      path.substring(0, path.lastIndexOf("/") + 1) === folder &&
      getFileName(path).toLowerCase() === base
    );

    if (sameName) return sameName;

    return imagePaths.find(path =>
      path.substring(0, path.lastIndexOf("/") + 1) === folder &&
      ["cover", "folder", "album", "artwork"].includes(getFileName(path).toLowerCase())
    ) || "";
  }

  async function scanLibrary() {
    list.innerHTML = `
      <div class="loading-state">
        <div class="loader"></div>
        <p>Scanning your GitHub music library...</p>
      </div>`;

    empty.classList.add("hidden");
    setConnection(false, "CONNECTING");

    try {
      if (!config.owner || !config.repo || !config.branch) {
        throw new Error("Please configure your GitHub repository in Settings.");
      }

      const api = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/git/trees/${encodeURIComponent(config.branch)}?recursive=1`;

      const response = await fetch(api, {
        headers: { "Accept": "application/vnd.github+json" }
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error("Repository or branch not found. Check your settings.");
        }
        if (response.status === 403) {
          throw new Error("GitHub API rate limit reached. Please try again later.");
        }
        throw new Error(`GitHub returned error ${response.status}.`);
      }

      const data = await response.json();

      if (data.truncated) {
        notify("GitHub returned a partial file list. Consider splitting your library.");
      }

      const prefix = (config.folder || "").replace(/^\/+|\/+$/g, "");
      const files = (data.tree || []).filter(item => {
        if (item.type !== "blob") return false;
        if (!prefix) return true;
        return item.path.startsWith(prefix + "/");
      });

      const imageFiles = files
        .map(item => item.path)
        .filter(path => IMAGE_EXTENSIONS.includes(path.split(".").pop().toLowerCase()));

      tracks = files
        .filter(item => AUDIO_EXTENSIONS.includes(item.path.split(".").pop().toLowerCase()))
        .map(item => {
          const path = item.path;
          const format = getFormat(path);
          return {
            id: path,
            path,
            name: getFileName(path).replace(/[_-]+/g, " "),
            format,
            size: item.size || 0,
            url: rawUrl(path),
            cover: findCover(path, imageFiles)
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      setConnection(true, "GITHUB CONNECTED");
      $("sidebar-count").textContent = `${tracks.length} tracks available`;

      if (!tracks.length) {
        list.innerHTML = "";
        empty.classList.remove("hidden");
        $("track-count").textContent = "0";
        notify("No supported audio files found in your music folder.");
      } else {
        renderTracks();
        notify(`Loaded ${tracks.length} music files.`);
      }
    } catch (error) {
      list.innerHTML = "";
      empty.classList.remove("hidden");
      setConnection(false, "NOT CONNECTED");
      $("sidebar-count").textContent = "Library unavailable";
      $("track-count").textContent = "0";
      notify(error.message);
      console.error("MSMI MUSIC:", error);
    }
  }

  function getFilteredTracks() {
    let result = [...tracks];

    if (currentView === "favorites") {
      result = result.filter(track => favorites.has(track.id));
    }

    if (currentFilter === "mp3") {
      result = result.filter(track => track.format === "MP3");
    } else if (currentFilter === "lossless") {
      result = result.filter(track => ["FLAC", "WAV"].includes(track.format));
    }

    const query = search.value.trim().toLowerCase();

    if (query) {
      result = result.filter(track =>
        track.name.toLowerCase().includes(query) ||
        track.format.toLowerCase().includes(query) ||
        track.path.toLowerCase().includes(query)
      );
    }

    return result;
  }

  function renderTracks() {
    visibleTracks = getFilteredTracks();

    $("view-title").innerHTML =
      currentView === "favorites" ? "Favorites" : "All Tracks";

    $("track-count").textContent = visibleTracks.length;

    list.innerHTML = "";

    if (!visibleTracks.length) {
      empty.classList.remove("hidden");
      $("empty-state").querySelector("h3").textContent =
        currentView === "favorites" ? "No favorites yet" : "No matching music";
      $("empty-state").querySelector("p").textContent =
        currentView === "favorites"
          ? "Tap the heart icon on a track to save it here."
          : "Try another search or filter.";
      return;
    }

    empty.classList.add("hidden");

    visibleTracks.forEach((track, index) => {
      const playing = currentIndex >= 0 && tracks[currentIndex]?.id === track.id;
      const favorite = favorites.has(track.id);

      const coverHTML = track.cover
        ? `<img src="${safeText(rawUrl(track.cover))}" alt="" class="track-cover" loading="lazy" onerror="this.remove()">`
        : `<div class="track-cover">♫</div>`;

      const row = document.createElement("div");
      row.className = `track-row${playing ? " playing" : ""}`;
      row.dataset.trackId = track.id;

      row.innerHTML = `
        <span class="track-number">${playing && !audio.paused ? "♫" : String(index + 1).padStart(2, "0")}</span>
        <div class="track-title-cell">
          ${coverHTML}
          <div class="track-name">
            <strong>${safeText(track.name)}</strong>
            <small>MSMI MUSIC LIBRARY</small>
          </div>
        </div>
        <span class="format-tag">${safeText(track.format)}</span>
        <span class="quality">${getQuality(track.format)}</span>
        <button class="favorite-button${favorite ? " active" : ""}" data-favorite="${safeText(track.id)}" title="Favorite">${favorite ? "♥" : "♡"}</button>
        <span class="track-duration">${playing ? formatTime(audio.duration) : "--:--"}</span>
      `;

      row.addEventListener("click", event => {
        if (event.target.closest("[data-favorite]")) return;
        playTrackById(track.id);
      });

      list.appendChild(row);
    });
  }

  function updatePlayerFavorite() {
    const track = tracks[currentIndex];
    const button = $("player-favorite");

    if (!track) {
      button.classList.remove("active");
      button.textContent = "♡";
      return;
    }

    const active = favorites.has(track.id);
    button.classList.toggle("active", active);
    button.textContent = active ? "♥" : "♡";
  }

  function playTrackById(id) {
    const index = tracks.findIndex(track => track.id === id);
    if (index === -1) return;

    currentIndex = index;
    const track = tracks[index];

    audio.src = track.url;
    audio.load();

    $("now-title").textContent = track.name;
    $("now-artist").textContent = `${track.format} • MSMI MUSIC`;

    const mini = $("mini-cover");
    mini.innerHTML = track.cover
      ? `<img src="${safeText(rawUrl(track.cover))}" alt="">`
      : "♫";

    updatePlayerFavorite();
    renderTracks();

    audio.play().then(() => {
      $("play-button").textContent = "Ⅱ";
      renderTracks();
    }).catch(error => {
      $("play-button").textContent = "▶";
      notify("Unable to play this file. The format may not be supported by your browser.");
      console.error(error);
    });
  }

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
    if (previous < 0) previous = tracks.length - 1;

    playTrackById(tracks[previous].id);
  }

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

  // Track list favorite buttons
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-favorite]");
    if (button) toggleFavorite(button.dataset.favorite);
  });

  $("player-favorite").addEventListener("click", () => {
    if (currentIndex >= 0) toggleFavorite(tracks[currentIndex].id);
  });

  $("play-button").addEventListener("click", () => {
    if (currentIndex === -1) {
      if (tracks.length) playTrackById(tracks[0].id);
      return;
    }

    if (audio.paused) {
      audio.play().then(() => {
        $("play-button").textContent = "Ⅱ";
      }).catch(() => notify("Playback could not start."));
    } else {
      audio.pause();
    }
  });

  audio.addEventListener("play", () => {
    $("play-button").textContent = "Ⅱ";
    renderTracks();
  });

  audio.addEventListener("pause", () => {
    $("play-button").textContent = "▶";
    renderTracks();
  });

  audio.addEventListener("ended", () => {
    if (repeat) {
      audio.currentTime = 0;
      audio.play();
    } else {
      playNext();
    }
  });

  audio.addEventListener("timeupdate", () => {
    if (!Number.isFinite(audio.duration)) return;
    $("progress").value = (audio.currentTime / audio.duration) * 100;
    $("current-time").textContent = formatTime(audio.currentTime);
    $("duration").textContent = formatTime(audio.duration);
  });

  audio.addEventListener("loadedmetadata", () => {
    $("duration").textContent = formatTime(audio.duration);
    renderTracks();
  });

  audio.addEventListener("error", () => {
    if (audio.src) notify("Audio could not be loaded. Check the file and its format.");
  });

  $("progress").addEventListener("input", event => {
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = (Number(event.target.value) / 100) * audio.duration;
    }
  });

  $("volume").addEventListener("input", event => {
    audio.volume = Number(event.target.value);
  });

  $("previous-button").addEventListener("click", playPrevious);
  $("next-button").addEventListener("click", playNext);

  $("shuffle-button").addEventListener("click", () => {
    shuffle = !shuffle;
    $("shuffle-button").classList.toggle("selected", shuffle);
    notify(shuffle ? "Shuffle enabled" : "Shuffle disabled");
  });

  $("repeat-button").addEventListener("click", () => {
    repeat = !repeat;
    $("repeat-button").classList.toggle("selected", repeat);
    notify(repeat ? "Repeat enabled" : "Repeat disabled");
  });

  search.addEventListener("input", renderTracks);

  document.querySelectorAll(".filter-chip").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach(item => item.classList.remove("active"));
      button.classList.add("active");
      currentFilter = button.dataset.filter;
      renderTracks();
    });
  });

  document.querySelectorAll(".nav-item").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach(item => item.classList.remove("active"));
      button.classList.add("active");
      currentView = button.dataset.view;
      renderTracks();
      $("library-section").scrollIntoView({ behavior: "smooth" });
    });
  });

  $("explore-button").addEventListener("click", () => {
    $("library-section").scrollIntoView({ behavior: "smooth" });
  });

  $("refresh-button").addEventListener("click", scanLibrary);
  $("empty-refresh").addEventListener("click", scanLibrary);

  // Settings
  const modal = $("settings-modal");

  function openSettings() {
    $("repo-owner").value = config.owner || "";
    $("repo-name").value = config.repo || "";
    $("repo-branch").value = config.branch || "main";
    $("repo-folder").value = config.folder || "music";
    modal.classList.remove("hidden");
  }

  $("settings-open").addEventListener("click", openSettings);
  $("settings-close").addEventListener("click", () => modal.classList.add("hidden"));

  modal.addEventListener("click", event => {
    if (event.target === modal) modal.classList.add("hidden");
  });

  $("settings-save").addEventListener("click", () => {
    const owner = $("repo-owner").value.trim();
    const repo = $("repo-name").value.trim();
    const branch = $("repo-branch").value.trim();
    const folder = $("repo-folder").value.trim();

    if (!owner || !repo || !branch) {
      notify("Enter your GitHub username, repository and branch.");
      return;
    }

    config = { owner, repo, branch, folder };
    localStorage.setItem("msmi-config", JSON.stringify(config));
    modal.classList.add("hidden");
    scanLibrary();
  });

  // Restore saved repository settings
  try {
    const saved = JSON.parse(localStorage.getItem("msmi-config") || "null");
    if (saved) config = { ...config, ...saved };
  } catch {
    console.warn("Saved settings could not be read.");
  }

  audio.volume = 0.8;
  scanLibrary();
})();
