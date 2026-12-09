
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const audio = $("audio-player");
  const list = $("track-list");
  const empty = $("empty-state");
  const search = $("search");

  const AUDIO_EXT = ["mp3", "flac", "wav", "m4a", "aac", "ogg", "oga", "opus"];
  const IMAGE_EXT = ["jpg", "jpeg", "png", "webp"];

  let config = { ...window.MSMI_CONFIG };
  let tracks = [];
  let currentIndex = -1;
  let currentView = "all";
  let currentFilter = "all";
  let shuffle = false;
  let repeat = false;
  let scanning = false;
  let favorites = new Set();

  try {
    favorites = new Set(JSON.parse(localStorage.getItem("msmi-favorites") || "[]"));
  } catch {}

  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

  const setText = (id, value) => {
    if ($(id)) $(id).textContent = value;
  };

  const formatTime = seconds => {
    if (!Number.isFinite(seconds)) return "--:--";
    return Math.floor(seconds / 60) + ":" +
      String(Math.floor(seconds % 60)).padStart(2, "0");
  };

  const extension = path => path.split(".").pop().toLowerCase();

  const fileName = path =>
    path.split("/").pop().replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");

  const rawUrl = path =>
    "https://raw.githubusercontent.com/" +
    encodeURIComponent(config.owner) + "/" +
    encodeURIComponent(config.repo) + "/" +
    encodeURIComponent(config.branch) + "/" +
    path.split("/").map(encodeURIComponent).join("/");

  function notify(message) {
    const toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove("show"), 3000);
  }

  function setConnection(online, message) {
    setText("connection-status", message);
    const status = $("connection-status");
    if (status) {
      status.style.color = online ? "#36d99a" : "#ff8585";
      status.previousElementSibling?.classList.toggle("online", online);
    }
  }

  function saveFavorites() {
    localStorage.setItem("msmi-favorites", JSON.stringify([...favorites]));
  }

  // Load metadata reader
  function loadMetadataReader() {
    if (window.jsmediatags) return Promise.resolve();

    if (window.msmiMetadataPromise) return window.msmiMetadataPromise;

    window.msmiMetadataPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Metadata reader could not load."));
      document.head.appendChild(script);
    });

    return window.msmiMetadataPromise;
  }

  // Convert embedded album artwork into an image URL
  function pictureToDataURL(picture) {
    if (!picture || !picture.data?.length) return "";

    try {
      const bytes = new Uint8Array(picture.data);
      let binary = "";

      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }

      return "data:" + (picture.format || "image/jpeg") +
        ";base64," + btoa(binary);
    } catch (error) {
      console.warn("Artwork conversion failed:", error);
      return "";
    }
  }

  // Read title, artist, album, year and embedded cover
  function readMetadata(track) {
    return new Promise(resolve => {
      if (!window.jsmediatags) {
        resolve(track);
        return;
      }

      window.jsmediatags.read(track.url, {
        onSuccess: result => {
          const tags = result.tags || {};

          track.name = tags.title || track.name;
          track.artist = tags.artist || "Unknown Artist";
          track.album = tags.album || "Unknown Album";
          track.year = tags.year || "";
          track.trackNumber = tags.track || "";
          track.art = pictureToDataURL(tags.picture);

          resolve(track);
        },

        onError: error => {
          console.warn("Metadata unavailable:", track.name, error);
          resolve(track);
        }
      });
    });
  }

  // Group songs into albums
  function getAlbums() {
    const groups = new Map();

    tracks.forEach(track => {
      const key = track.album + "::" + track.artist;

      if (!groups.has(key)) {
        groups.set(key, {
          name: track.album,
          artist: track.artist,
          year: track.year,
          cover: track.art || track.cover || "",
          tracks: []
        });
      }

      const album = groups.get(key);
      album.tracks.push(track);

      if (!album.cover) {
        album.cover = track.art || track.cover || "";
      }
    });

    return [...groups.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  // Group songs into artists
  function getArtists() {
    const groups = new Map();

    tracks.forEach(track => {
      if (!groups.has(track.artist)) {
        groups.set(track.artist, {
          name: track.artist,
          tracks: []
        });
      }

      groups.get(track.artist).tracks.push(track);
    });

    return [...groups.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  function coverHTML(track, className = "track-cover") {
    if (track.art) {
      return `<img class="${className}" src="${track.art}" alt="${esc(track.album)}" loading="lazy">`;
    }

    if (track.cover) {
      return `<img class="${className}" src="${esc(rawUrl(track.cover))}" alt="" loading="lazy">`;
    }

    return `<div class="${className} generated-cover"><span>♫</span><small>MSMI MUSIC</small></div>`;
  }

  // Add collection views without changing the existing login page
  function createCollectionViews() {
    const section = $("library-section");
    if (!section || $("album-view")) return;

    const albums = document.createElement("section");
    albums.id = "album-view";
    albums.className = "collection-view hidden";
    albums.innerHTML = `
      <div class="section-heading">
        <div>
          <div class="eyebrow section-eyebrow">YOUR COLLECTION</div>
          <h2>Albums <span class="count" id="album-count">0</span></h2>
        </div>
      </div>
      <div class="album-grid" id="album-grid"></div>
    `;

    const artists = document.createElement("section");
    artists.id = "artist-view";
    artists.className = "collection-view hidden";
    artists.innerHTML = `
      <div class="section-heading">
        <div>
          <div class="eyebrow section-eyebrow">THE VOICES</div>
          <h2>Artists <span class="count" id="artist-count">0</span></h2>
        </div>
      </div>
      <div class="artist-grid" id="artist-grid"></div>
    `;

    $("view-title")?.closest(".section-heading")?.after(albums, artists);

    const navigation = document.querySelector(".navigation");

    if (navigation && !navigation.querySelector('[data-view="albums"]')) {
      navigation.insertAdjacentHTML("beforeend", `
        <button class="nav-item" data-view="albums">
          <span class="nav-symbol">▦</span> Albums
        </button>
        <button class="nav-item" data-view="artists">
          <span class="nav-symbol">♬</span> Artists
        </button>
      `);
    }
  }

  function renderAlbums() {
    const grid = $("album-grid");
    if (!grid) return;

    const albums = getAlbums();
    setText("album-count", albums.length);

    grid.innerHTML = albums.map((album, index) => `
      <button class="album-card" data-album="${index}">
        ${
          album.cover.startsWith("data:")
            ? `<img src="${album.cover}" alt="${esc(album.name)}">`
            : album.cover
              ? `<img src="${esc(rawUrl(album.cover))}" alt="${esc(album.name)}">`
              : `<div class="album-art-generated"><span>♫</span><small>MSMI MUSIC</small></div>`
        }
        <strong>${esc(album.name)}</strong>
        <span>${esc(album.artist)}</span>
        <small>${album.tracks.length} TRACKS</small>
      </button>
    `).join("");

    grid.querySelectorAll("[data-album]").forEach(button => {
      button.addEventListener("click", () => {
        showAlbum(albums[Number(button.dataset.album)]);
      });
    });
  }

  function renderArtists() {
    const grid = $("artist-grid");
    if (!grid) return;

    const artists = getArtists();
    setText("artist-count", artists.length);

    grid.innerHTML = artists.map((artist, index) => `
      <button class="artist-card" data-artist="${index}">
        <span class="artist-avatar">♫</span>
        <strong>${esc(artist.name)}</strong>
        <small>${artist.tracks.length} TRACKS</small>
      </button>
    `).join("");

    grid.querySelectorAll("[data-artist]").forEach(button => {
      button.addEventListener("click", () => {
        showArtist(artists[Number(button.dataset.artist)]);
      });
    });
  }

  function renderSimpleRows(items, container) {
    container.innerHTML = items.map((track, index) => `
      <button class="simple-track" data-play="${esc(track.id)}">
        <span>${String(index + 1).padStart(2, "0")}</span>
        ${coverHTML(track, "simple-cover")}
        <span>
          <strong>${esc(track.name)}</strong>
          <small>${esc(track.artist)} · ${esc(track.album)}</small>
        </span>
        <small>${esc(track.format)}</small>
      </button>
    `).join("");

    container.querySelectorAll("[data-play]").forEach(button => {
      button.addEventListener("click", () => playTrack(button.dataset.play));
    });
  }

  function showAlbum(album) {
    $("album-view").classList.remove("hidden");
    $("artist-view").classList.add("hidden");
    $("track-list").classList.add("hidden");
    $("empty-state").classList.add("hidden");
    document.querySelector(".track-header")?.classList.add("hidden");
    document.querySelector(".filter-row")?.classList.add("hidden");

    $("album-view").innerHTML = `
      <button class="back-collection" id="back-albums">← ALL ALBUMS</button>
      <div class="album-detail-head">
        ${
          album.cover.startsWith("data:")
            ? `<img src="${album.cover}" alt="">`
            : album.cover
              ? `<img src="${esc(rawUrl(album.cover))}" alt="">`
              : `<div class="album-art-generated">♫</div>`
        }
        <div>
          <small>ALBUM</small>
          <h2>${esc(album.name)}</h2>
          <p>${esc(album.artist)} · ${album.tracks.length} songs ${esc(album.year)}</p>
        </div>
      </div>
      <div class="album-detail-list" id="album-detail-list"></div>
    `;

    $("back-albums").onclick = () => setView("albums");
    renderSimpleRows(album.tracks, $("album-detail-list"));
  }

  function showArtist(artist) {
    $("artist-view").classList.remove("hidden");
    $("album-view").classList.add("hidden");
    $("track-list").classList.add("hidden");
    $("empty-state").classList.add("hidden");
    document.querySelector(".track-header")?.classList.add("hidden");
    document.querySelector(".filter-row")?.classList.add("hidden");

    $("artist-view").innerHTML = `
      <button class="back-collection" id="back-artists">← ALL ARTISTS</button>
      <div class="artist-detail-head">
        <span class="artist-avatar large">♫</span>
        <div>
          <small>ARTIST</small>
          <h2>${esc(artist.name)}</h2>
          <p>${artist.tracks.length} songs</p>
        </div>
      </div>
      <div class="album-detail-list" id="artist-track-list"></div>
    `;

    $("back-artists").onclick = () => setView("artists");
    renderSimpleRows(artist.tracks, $("artist-track-list"));
  }

  function setView(view) {
    currentView = view;

    document.querySelectorAll(".nav-item").forEach(button => {
      button.classList.toggle("active", button.dataset.view === view);
    });

    $("album-view")?.classList.toggle("hidden", view !== "albums");
    $("artist-view")?.classList.toggle("hidden", view !== "artists");

    const collection = view === "albums" || view === "artists";
    $("track-list")?.classList.toggle("hidden", collection);
    $("empty-state")?.classList.toggle("hidden", collection);
    document.querySelector(".track-header")?.classList.toggle("hidden", collection);
    document.querySelector(".filter-row")?.classList.toggle("hidden", collection);

    if (view === "albums") renderAlbums();
    else if (view === "artists") renderArtists();
    else renderTracks();
  }

  function getFilteredTracks() {
    let result = [...tracks];

    if (currentView === "favorites") {
      result = result.filter(track => favorites.has(track.id));
    }

    if (currentFilter === "mp3") {
      result = result.filter(track => track.format === "MP3");
    }

    if (currentFilter === "lossless") {
      result = result.filter(track => ["FLAC", "WAV"].includes(track.format));
    }

    const query = (search?.value || "").trim().toLowerCase();

    if (query) {
      result = result.filter(track =>
        [track.name, track.artist, track.album, track.format]
          .join(" ").toLowerCase().includes(query)
      );
    }

    return result;
  }

  function renderTracks() {
    if (!list) return;

    const visible = getFilteredTracks();
    const title = currentView === "favorites" ? "Favorites" : "All Tracks";

    if ($("view-title")) {
      $("view-title").innerHTML =
        `${title} <span class="count" id="track-count">${visible.length}</span>`;
    }

    list.innerHTML = "";

    if (!visible.length) {
      empty?.classList.remove("hidden");
      const heading = empty?.querySelector("h3");
      const paragraph = empty?.querySelector("p");

      if (heading) heading.textContent =
        currentView === "favorites" ? "No favorites yet" : "No matching music";

      if (paragraph) paragraph.textContent =
        currentView === "favorites"
          ? "Tap the heart icon to save music."
          : "Try another search or filter.";

      return;
    }

    empty?.classList.add("hidden");

    visible.forEach((track, index) => {
      const playing = tracks[currentIndex]?.id === track.id;
      const favorite = favorites.has(track.id);
      const row = document.createElement("div");

      row.className = "track-row" + (playing ? " playing" : "");

      row.innerHTML = `
        <span class="track-number">${playing && !audio.paused ? "♫" : String(index + 1).padStart(2, "0")}</span>
        <div class="track-title-cell">
          ${coverHTML(track)}
          <div class="track-name">
            <strong>${esc(track.name)}</strong>
            <small>${esc(track.artist)} · ${esc(track.album)}</small>
          </div>
        </div>
        <span class="format-tag">${esc(track.format)}</span>
        <span class="quality">${["FLAC", "WAV"].includes(track.format) ? "LOSSLESS" : "STANDARD"}</span>
        <button class="favorite-button ${favorite ? "active" : ""}" data-favorite="${esc(track.id)}">${favorite ? "♥" : "♡"}</button>
        <span class="track-duration">${playing ? formatTime(audio.duration) : "--:--"}</span>
      `;

      row.addEventListener("click", event => {
        if (event.target.closest("[data-favorite]")) return;
        playTrack(track.id);
      });

      row.querySelector("[data-favorite]").addEventListener("click", event => {
        event.stopPropagation();
        toggleFavorite(track.id);
      });

      list.appendChild(row);
    });
  }

  function toggleFavorite(id) {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);

    saveFavorites();
    updatePlayerFavorite();
    renderTracks();
  }

  function updatePlayerFavorite() {
    const track = tracks[currentIndex];
    const button = $("player-favorite");
    if (!button) return;

    const active = track && favorites.has(track.id);
    button.textContent = active ? "♥" : "♡";
    button.classList.toggle("active", !!active);
  }

  async function playTrack(id) {
    const index = tracks.findIndex(track => track.id === id);
    if (index < 0) return;

    currentIndex = index;
    const track = tracks[index];

    audio.src = track.url;
    audio.load();

    setText("now-title", track.name);
    setText("now-artist", track.artist + " · " + track.album);

    const mini = $("mini-cover");
    if (mini) mini.innerHTML = coverHTML(track, "mini-cover-image");

    setText("current-time", "0:00");
    setText("duration", "0:00");
    if ($("progress")) $("progress").value = 0;

    updatePlayerFavorite();
    renderTracks();

    try {
      await audio.play();
      setText("play-button", "Ⅱ");
    } catch (error) {
      console.error("Playback error:", error);
      setText("play-button", "▶");
      notify("Unable to play this audio file. Check its format and URL.");
    }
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

    playTrack(tracks[next].id);
  }

  function playPrevious() {
    if (!tracks.length) return;

    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }

    let previous = currentIndex - 1;
    if (previous < 0) previous = tracks.length - 1;
    playTrack(tracks[previous].id);
  }

  async function scanLibrary() {
    if (scanning) return;
    scanning = true;

    list.innerHTML = `
      <div class="loading-state">
        <div class="loader"></div>
        <p>Reading your music collection...</p>
      </div>
    `;

    empty?.classList.add("hidden");
    setConnection(false, "SCANNING");

    try {
      const url =
        `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/git/trees/${encodeURIComponent(config.branch)}?recursive=1`;

      const response = await fetch(url, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error("GitHub request failed: HTTP " + response.status);
      }

      const data = await response.json();
      const prefix = String(config.folder || "").replace(/^\/+|\/+$/g, "");

      const files = (data.tree || []).filter(item =>
        item.type === "blob" &&
        (!prefix || item.path.startsWith(prefix + "/"))
      );

      const imageFiles = files
        .map(item => item.path)
        .filter(path => IMAGE_EXT.includes(extension(path)));

      tracks = files
        .filter(item => AUDIO_EXT.includes(extension(item.path)))
        .map(item => {
          const path = item.path;
          const sameName = imageFiles.find(image =>
            image.replace(/\.[^.]+$/, "").toLowerCase() ===
            path.replace(/\.[^.]+$/, "").toLowerCase()
          );

          return {
            id: path,
            path,
            name: fileName(path),
            artist: "Unknown Artist",
            album: "Unknown Album",
            year: "",
            format: extension(path).toUpperCase(),
            url: rawUrl(path),
            cover: sameName || "",
            art: ""
          };
        });

      if (tracks.length) {
        try {
          await loadMetadataReader();

          // Read in small batches to avoid overwhelming the browser.
          for (let i = 0; i < tracks.length; i += 3) {
            await Promise.all(tracks.slice(i, i + 3).map(readMetadata));
            setText("sidebar-count", "Reading tags " +
              Math.min(i + 3, tracks.length) + "/" + tracks.length);
          }
        } catch (error) {
          notify(error.message);
        }
      }

      tracks.sort((a, b) =>
        a.album.localeCompare(b.album) || a.name.localeCompare(b.name)
      );

      createCollectionViews();
      setConnection(true, "GITHUB CONNECTED");

      setText("sidebar-count",
        tracks.length + " tracks · " + getAlbums().length + " albums");

      setView("all");

      if (!tracks.length) {
        empty?.classList.remove("hidden");
        notify("No supported audio files found in " + prefix);
      } else {
        notify("Loaded " + tracks.length + " tracks, " +
          getAlbums().length + " albums and " + getArtists().length + " artists.");
      }
    } catch (error) {
      console.error(error);
      setConnection(false, "NOT CONNECTED");
      empty?.classList.remove("hidden");
      if (empty?.querySelector("h3")) empty.querySelector("h3").textContent = "Library unavailable";
      if (empty?.querySelector("p")) empty.querySelector("p").textContent = error.message;
      notify(error.message);
    } finally {
      scanning = false;
    }
  }

  // Playback controls
  $("play-button")?.addEventListener("click", async () => {
    if (currentIndex < 0) {
      if (tracks[0]) playTrack(tracks[0].id);
      return;
    }

    if (audio.paused) {
      try { await audio.play(); } catch { notify("Playback could not start."); }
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

  audio.addEventListener("ended", () => {
    if (repeat) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      playNext();
    }
  });

  audio.addEventListener("timeupdate", () => {
    if (!Number.isFinite(audio.duration)) return;

    if ($("progress")) {
      $("progress").value = audio.currentTime / audio.duration * 100;
    }

    setText("current-time", formatTime(audio.currentTime));
    setText("duration", formatTime(audio.duration));
  });

  $("progress")?.addEventListener("input", event => {
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = Number(event.target.value) / 100 * audio.duration;
    }
  });

  audio.volume = 0.8;
  $("volume")?.addEventListener("input", event => {
    audio.volume = Number(event.target.value);
  });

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

  $("player-favorite")?.addEventListener("click", () => {
    if (tracks[currentIndex]) toggleFavorite(tracks[currentIndex].id);
  });

  search?.addEventListener("input", () => {
    if (currentView === "all" || currentView === "favorites") renderTracks();
  });

  document.addEventListener("click", event => {
    const button = event.target.closest(".nav-item");
    if (button?.dataset.view) setView(button.dataset.view);
  });

  document.querySelectorAll(".filter-chip").forEach(button => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach(item =>
        item.classList.remove("active")
      );

      button.classList.add("active");
      currentFilter = button.dataset.filter || "all";
      renderTracks();
    });
  });

  $("explore-button")?.addEventListener("click", () =>
    $("library-section")?.scrollIntoView({ behavior: "smooth" })
  );

  $("refresh-button")?.addEventListener("click", scanLibrary);
  $("empty-refresh")?.addEventListener("click", scanLibrary);

  // Settings
  const modal = $("settings-modal");

  $("settings-open")?.addEventListener("click", () => {
    $("repo-owner").value = config.owner || "";
    $("repo-name").value = config.repo || "";
    $("repo-branch").value = config.branch || "";
    $("repo-folder").value = config.folder || "";
    modal?.classList.remove("hidden");
  });

  $("settings-close")?.addEventListener("click", () =>
    modal?.classList.add("hidden")
  );

  modal?.addEventListener("click", event => {
    if (event.target === modal) modal.classList.add("hidden");
  });

  $("settings-save")?.addEventListener("click", () => {
    const nextConfig = {
      owner: $("repo-owner").value.trim(),
      repo: $("repo-name").value.trim(),
      branch: $("repo-branch").value.trim(),
      folder: $("repo-folder").value.trim()
    };

    if (!nextConfig.owner || !nextConfig.repo || !nextConfig.branch) {
      notify("Enter your GitHub username, repository and branch.");
      return;
    }

    config = nextConfig;

    try {
      localStorage.setItem("msmi-config", JSON.stringify(config));
    } catch {}

    modal.classList.add("hidden");
    scanLibrary();
  });

  try {
    const saved = JSON.parse(localStorage.getItem("msmi-config") || "null");
    if (saved) config = { ...config, ...saved };
  } catch {}

  createCollectionViews();
  setText("sidebar-count", "Connecting to music library...");
  scanLibrary();
})();
