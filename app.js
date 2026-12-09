
/* =========================================================
   MSMI MUSIC — APP.JS
   Music library, metadata, albums, artists and player
   Login is handled separately by auth.js.
========================================================= */

(() => {
  "use strict";

  const CONFIG = window.MSMI_CONFIG || {};
  const OWNER = CONFIG.owner || "shekmohammedirfan";
  const REPO = CONFIG.repo || "MSMIMUSIC";
  const BRANCH = CONFIG.branch || "main";
  const MUSIC_FOLDER = CONFIG.folder || "MSMI_SONG";

  const API =
    `https://api.github.com/repos/${OWNER}/${REPO}/git/trees/${BRANCH}?recursive=1`;

  const RAW =
    `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}/`;

  const AUDIO_EXTENSIONS = [
    "mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus"
  ];

  let tracks = [];
  let filteredTracks = [];
  let currentIndex = -1;
  let currentView = "discover";
  let currentAlbum = null;
  let currentArtist = null;
  let favorites = new Set();
  let playlists = [];
  let isShuffle = false;
  let repeatMode = 0;
  let metadataReaderPromise = null;
  let scanInProgress = false;

  const audio = document.getElementById("audio-player");

  const $ = (selector) => document.querySelector(selector);

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function filenameTitle(filename) {
    return filename
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function setText(selector, value) {
    const element = $(selector);
    if (element) element.textContent = value;
  }

  function showToast(message) {
    const toast = $("#toast");

    if (toast) {
      toast.textContent = message;
      toast.classList.add("show");

      clearTimeout(showToast.timer);
      showToast.timer = setTimeout(() => {
        toast.classList.remove("show");
      }, 2500);
    } else {
      console.log("[MSMI MUSIC]", message);
    }
  }

  function setStatus(message) {
    const element = $("#connection-status");
    if (element) element.textContent = message;
  }

  function pictureToDataURL(picture) {
    if (!picture || !picture.data || !picture.format) return "";

    try {
      const bytes = picture.data;
      let binary = "";

      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }

      return `data:${picture.format};base64,${btoa(binary)}`;
    } catch (error) {
      console.warn("Could not extract album artwork:", error);
      return "";
    }
  }

  /* ---------------------------------------------------------
     LOAD TAG READER
  --------------------------------------------------------- */

  function loadMetadataReader() {
    if (window.jsmediatags) return Promise.resolve(true);

    if (metadataReaderPromise) return metadataReaderPromise;

    metadataReaderPromise = new Promise((resolve) => {
      const script = document.createElement("script");

      script.src =
        "https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js";

      script.onload = () => {
        if (window.jsmediatags) {
          console.log("MSMI MUSIC: Metadata reader loaded.");
          resolve(true);
        } else {
          console.error("Metadata library loaded without jsmediatags.");
          resolve(false);
        }
      };

      script.onerror = () => {
        console.error("Could not load metadata library.");
        resolve(false);
      };

      document.head.appendChild(script);
    });

    return metadataReaderPromise;
  }

  /* ---------------------------------------------------------
     READ EMBEDDED AUDIO METADATA

     Fetches the audio as a Blob and passes a File object to
     jsmediatags. This avoids relying on its remote URL reader.
  --------------------------------------------------------- */

  async function readMetadata(track) {
    try {
      const response = await fetch(track.url, {
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const blob = await response.blob();

      const file = new File(
        [blob],
        track.filename,
        {
          type: blob.type || "audio/mpeg"
        }
      );

      return await new Promise((resolve) => {
        window.jsmediatags.read(file, {
          onSuccess(result) {
            const tags = result.tags || {};

            track.name = tags.title || track.name;
            track.artist = tags.artist || "Unknown Artist";
            track.album = tags.album || "Unknown Album";
            track.year = tags.year || "";
            track.trackNumber = tags.track || "";
            track.art = pictureToDataURL(tags.picture);

            track.metadataLoaded = true;

            console.log("MSMI MUSIC metadata loaded:", {
              song: track.name,
              artist: track.artist,
              album: track.album,
              artwork: !!track.art
            });

            resolve(track);
          },

          onError(error) {
            console.error(
              "Metadata reading failed:",
              track.filename,
              error
            );

            track.metadataError = String(
              error?.info || error?.type || "Tag reading failed"
            );

            resolve(track);
          }
        });
      });

    } catch (error) {
      console.error(
        "Could not download/read audio metadata:",
        track.filename,
        error
      );

      track.metadataError = error.message;
      return track;
    }
  }

  /* ---------------------------------------------------------
     SCAN GITHUB MUSIC FOLDER
  --------------------------------------------------------- */

  async function scanLibrary() {
    if (scanInProgress) return;

    scanInProgress = true;
    setStatus("Scanning music library...");

    try {
      const response = await fetch(API, {
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error(`GitHub API error: ${response.status}`);
      }

      const data = await response.json();

      const prefix = MUSIC_FOLDER.replace(/^\/|\/$/g, "") + "/";

      const musicFiles = (data.tree || []).filter((item) => {
        if (item.type !== "blob") return false;
        if (!item.path.startsWith(prefix)) return false;

        const extension = item.path.split(".").pop().toLowerCase();

        return AUDIO_EXTENSIONS.includes(extension);
      });

      if (!musicFiles.length) {
        tracks = [];
        renderTracks();
        setStatus("No music files found.");
        showToast("No songs found in MSMI_SONG.");
        return;
      }

      tracks = musicFiles.map((file, index) => {
        const filename = file.path.split("/").pop();
        const extension = filename.split(".").pop().toLowerCase();

        return {
          id: index,
          filename,
          path: file.path,
          url: RAW + file.path.split("/").map(encodeURIComponent).join("/"),
          name: filenameTitle(filename),
          artist: "Unknown Artist",
          album: "Unknown Album",
          year: "",
          trackNumber: "",
          format: extension,
          art: "",
          metadataLoaded: false
        };
      });

      renderTracks();

      const readerAvailable = await loadMetadataReader();

      if (!readerAvailable) {
        setStatus("Metadata reader unavailable.");
        showToast("Could not load metadata reader.");
        return;
      }

      let completed = 0;
      const total = tracks.length;

      /*
       * Three songs are processed at a time to avoid excessive
       * simultaneous downloads.
       */
      for (let i = 0; i < tracks.length; i += 3) {
        const batch = tracks.slice(i, i + 3);

        await Promise.all(
          batch.map(async (track) => {
            await readMetadata(track);
            completed++;

            setStatus(
              `Reading song information ${completed}/${total}`
            );
          })
        );

        renderCurrentView();
      }

      filteredTracks = [...tracks];

      renderCurrentView();
      updateSidebarCount();

      setStatus(`${tracks.length} songs loaded`);

      const albums = getAlbums();

      console.log("MSMI MUSIC library scan completed:", {
        songs: tracks.length,
        albums: albums.length,
        metadataRead: tracks.filter(t => t.metadataLoaded).length,
        artworkFound: tracks.filter(t => t.art).length
      });

      showToast(
        `Library loaded: ${tracks.length} songs, ${albums.length} albums`
      );

    } catch (error) {
      console.error("MSMI MUSIC library scan failed:", error);
      setStatus("Library loading failed.");
      showToast("Could not load music library.");
    } finally {
      scanInProgress = false;
    }
  }

  /* ---------------------------------------------------------
     ALBUM AND ARTIST GROUPING
  --------------------------------------------------------- */

  function getAlbums() {
    const groups = new Map();

    tracks.forEach((track) => {
      const album = track.album || "Unknown Album";
      const artist = track.artist || "Unknown Artist";

      const key = album.trim().toLowerCase();

      if (!groups.has(key)) {
        groups.set(key, {
          name: album,
          artist,
          tracks: [],
          art: track.art || "",
          year: track.year || ""
        });
      }

      const group = groups.get(key);

      group.tracks.push(track);

      if (!group.art && track.art) {
        group.art = track.art;
      }

      if (group.artist === "Unknown Artist" &&
          artist !== "Unknown Artist") {
        group.artist = artist;
      }

      if (!group.year && track.year) {
        group.year = track.year;
      }
    });

    return Array.from(groups.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  function getArtists() {
    const groups = new Map();

    tracks.forEach((track) => {
      const artist = track.artist || "Unknown Artist";
      const key = artist.trim().toLowerCase();

      if (!groups.has(key)) {
        groups.set(key, {
          name: artist,
          tracks: [],
          art: track.art || ""
        });
      }

      const group = groups.get(key);
      group.tracks.push(track);

      if (!group.art && track.art) {
        group.art = track.art;
      }
    });

    return Array.from(groups.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  /* ---------------------------------------------------------
     COVER ART
  --------------------------------------------------------- */

  function coverHTML(track, className = "cover") {
    if (track && track.art) {
      return `
        <img
          class="${className}"
          src="${track.art}"
          alt="${escapeHTML(track.album || track.name)}"
          loading="lazy"
        >
      `;
    }

    return `
      <div class="${className} cover-placeholder">
        <span>♫</span>
      </div>
    `;
  }

  /* ---------------------------------------------------------
     TRACK LIST
  --------------------------------------------------------- */

  function renderTracks(list = filteredTracks) {
    const container = $("#track-list");
    if (!container) return;

    if (!list.length) {
      container.innerHTML = "";

      const empty = $("#empty-state");
      if (empty) empty.style.display = "block";

      setText("#track-count", "0 songs");
      return;
    }

    const empty = $("#empty-state");
    if (empty) empty.style.display = "none";

    container.innerHTML = list.map((track) => {
      const index = tracks.indexOf(track);
      const favorite = favorites.has(track.id);

      return `
        <div class="track-row"
             data-track-id="${track.id}"
             data-index="${index}">

          <div class="track-main">
            ${coverHTML(track, "track-cover")}

            <div class="track-info">
              <div class="track-title">
                ${escapeHTML(track.name)}
              </div>

              <div class="track-subtitle">
                ${escapeHTML(track.artist)}
              </div>
            </div>
          </div>

          <div class="track-album">
            ${escapeHTML(track.album)}
          </div>

          <div class="track-year">
            ${escapeHTML(track.year || "")}
          </div>

          <button class="track-favorite"
                  data-favorite="${track.id}"
                  title="Favorite">
            ${favorite ? "♥" : "♡"}
          </button>

          <button class="track-play"
                  data-play="${index}"
                  title="Play">
            ▶
          </button>
        </div>
      `;
    }).join("");

    setText("#track-count", `${list.length} songs`);
  }

  /* ---------------------------------------------------------
     ALBUM CARDS
  --------------------------------------------------------- */

  function renderAlbums() {
    const container = $("#track-list");
    if (!container) return;

    const albums = getAlbums();

    if (!albums.length) {
      container.innerHTML = `
        <div class="empty-library">
          No albums found.
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="msmi-card-grid">
        ${albums.map((album, index) => `
          <button class="msmi-album-card"
                  data-album="${index}">

            ${
              album.art
                ? `<img src="${album.art}" alt="${escapeHTML(album.name)}">`
                : `<div class="msmi-album-placeholder">♫</div>`
            }

            <div class="msmi-card-title">
              ${escapeHTML(album.name)}
            </div>

            <div class="msmi-card-subtitle">
              ${escapeHTML(album.artist)}
            </div>

            <div class="msmi-card-subtitle">
              ${album.tracks.length} songs
            </div>
          </button>
        `).join("")}
      </div>
    `;

    setText("#track-count", `${albums.length} albums`);
  }

  /* ---------------------------------------------------------
     ARTIST CARDS
  --------------------------------------------------------- */

  function renderArtists() {
    const container = $("#track-list");
    if (!container) return;

    const artists = getArtists();

    container.innerHTML = `
      <div class="msmi-card-grid">
        ${artists.map((artist, index) => `
          <button class="msmi-album-card"
                  data-artist="${index}">

            ${
              artist.art
                ? `<img src="${artist.art}" alt="${escapeHTML(artist.name)}">`
                : `<div class="msmi-album-placeholder">♫</div>`
            }

            <div class="msmi-card-title">
              ${escapeHTML(artist.name)}
            </div>

            <div class="msmi-card-subtitle">
              ${artist.tracks.length} songs
            </div>
          </button>
        `).join("")}
      </div>
    `;

    setText("#track-count", `${artists.length} artists`);
  }

  /* ---------------------------------------------------------
     PLAYER
  --------------------------------------------------------- */

  function playTrack(index) {
    if (index < 0 || index >= tracks.length) return;

    currentIndex = index;

    const track = tracks[index];

    audio.src = track.url;
    audio.load();

    audio.play().then(() => {
      updatePlayerUI(track);
    }).catch((error) => {
      console.error("Playback error:", error);
      showToast("Could not play this song.");
    });

    updatePlayerUI(track);
    highlightPlayingTrack();
  }

  function updatePlayerUI(track) {
    if (!track) return;

    setText("#now-title", track.name);
    setText("#now-artist", track.artist);

    const miniCover = $("#mini-cover");

    if (miniCover) {
      miniCover.innerHTML = coverHTML(track, "mini-cover-image");
    }

    const heroCover = $("#hero-cover");

    if (heroCover) {
      heroCover.innerHTML = coverHTML(track, "hero-cover-image");
    }

    const playButton = $("#player-play");

    if (playButton) {
      playButton.textContent = audio.paused ? "▶" : "Ⅱ";
    }
  }

  function highlightPlayingTrack() {
    document.querySelectorAll(".track-row").forEach((row) => {
      const index = Number(row.dataset.index);
      row.classList.toggle("playing", index === currentIndex);
    });
  }

  function togglePlay() {
    if (!audio.src && tracks.length) {
      playTrack(0);
      return;
    }

    if (audio.paused) {
      audio.play().catch(console.error);
    } else {
      audio.pause();
    }

    const button = $("#player-play");
    if (button) button.textContent = audio.paused ? "▶" : "Ⅱ";
  }

  function nextTrack() {
    if (!tracks.length) return;

    let next;

    if (isShuffle) {
      next = Math.floor(Math.random() * tracks.length);
    } else {
      next = currentIndex + 1;
    }

    if (next >= tracks.length) {
      if (repeatMode === 2) {
        next = 0;
      } else {
        return;
      }
    }

    playTrack(next);
  }

  function previousTrack() {
    if (!tracks.length) return;

    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }

    let previous = currentIndex - 1;

    if (previous < 0) previous = tracks.length - 1;

    playTrack(previous);
  }

  /* ---------------------------------------------------------
     FAVORITES
  --------------------------------------------------------- */

  function toggleFavorite(id) {
    if (favorites.has(id)) {
      favorites.delete(id);
    } else {
      favorites.add(id);
    }

    try {
      localStorage.setItem(
        "msmi-music-favorites",
        JSON.stringify([...favorites])
      );
    } catch (error) {
      console.warn("Could not save favorites:", error);
    }

    renderCurrentView();
  }

  function loadFavorites() {
    try {
      const saved = JSON.parse(
        localStorage.getItem("msmi-music-favorites") || "[]"
      );

      favorites = new Set(saved);
    } catch {
      favorites = new Set();
    }
  }

  /* ---------------------------------------------------------
     VIEW MANAGEMENT
  --------------------------------------------------------- */

  function renderCurrentView() {
    if (currentView === "albums") {
      renderAlbums();
      return;
    }

    if (currentView === "artists") {
      renderArtists();
      return;
    }

    if (currentView === "favorites") {
      filteredTracks = tracks.filter((track) =>
        favorites.has(track.id)
      );
      renderTracks(filteredTracks);
      return;
    }

    if (currentView === "album-detail" && currentAlbum) {
      filteredTracks = currentAlbum.tracks;
      renderTracks(filteredTracks);
      return;
    }

    if (currentView === "artist-detail" && currentArtist) {
      filteredTracks = currentArtist.tracks;
      renderTracks(filteredTracks);
      return;
    }

    filteredTracks = [...tracks];
    renderTracks(filteredTracks);
  }

  function changeView(view) {
    currentView = view;
    currentAlbum = null;
    currentArtist = null;

    const titles = {
      discover: "Discover",
      albums: "Albums",
      artists: "Artists",
      favorites: "Favorites"
    };

    setText("#view-title", titles[view] || "Music");

    renderCurrentView();
    updateSidebarCount();
  }

  function updateSidebarCount() {
    setText("#sidebar-count", String(tracks.length));
  }

  /* ---------------------------------------------------------
     SEARCH
  --------------------------------------------------------- */

  function searchTracks(value) {
    const query = value.trim().toLowerCase();

    filteredTracks = tracks.filter((track) => {
      return [
        track.name,
        track.artist,
        track.album,
        track.year
      ].join(" ").toLowerCase().includes(query);
    });

    currentView = "search";
    renderTracks(filteredTracks);
  }

  /* ---------------------------------------------------------
     EVENTS
  --------------------------------------------------------- */

  function bindEvents() {
    document.addEventListener("click", (event) => {
      const play = event.target.closest("[data-play]");

      if (play) {
        playTrack(Number(play.dataset.play));
        return;
      }

      const favorite = event.target.closest("[data-favorite]");

      if (favorite) {
        toggleFavorite(Number(favorite.dataset.favorite));
        return;
      }

      const albumCard = event.target.closest("[data-album]");

      if (albumCard) {
        const album = getAlbums()[Number(albumCard.dataset.album)];

        if (album) {
          currentAlbum = album;
          currentView = "album-detail";
          setText("#view-title", album.name);
          renderCurrentView();
        }

        return;
      }

      const artistCard = event.target.closest("[data-artist]");

      if (artistCard) {
        const artist = getArtists()[Number(artistCard.dataset.artist)];

        if (artist) {
          currentArtist = artist;
          currentView = "artist-detail";
          setText("#view-title", artist.name);
          renderCurrentView();
        }

        return;
      }

      const nav = event.target.closest("[data-view]");

      if (nav) {
        changeView(nav.dataset.view);
      }
    });

    const search = $("#search");

    if (search) {
      search.addEventListener("input", () => {
        searchTracks(search.value);
      });
    }

    const playButton = $("#player-play");

    if (playButton) {
      playButton.addEventListener("click", togglePlay);
    }

    const nextButton = $("#player-next");

    if (nextButton) {
      nextButton.addEventListener("click", nextTrack);
    }

    const previousButton = $("#player-previous");

    if (previousButton) {
      previousButton.addEventListener("click", previousTrack);
    }

    const shuffleButton = $("#player-shuffle");

    if (shuffleButton) {
      shuffleButton.addEventListener("click", () => {
        isShuffle = !isShuffle;
        shuffleButton.classList.toggle("active", isShuffle);
        showToast(isShuffle ? "Shuffle enabled" : "Shuffle disabled");
      });
    }

    const repeatButton = $("#player-repeat");

    if (repeatButton) {
      repeatButton.addEventListener("click", () => {
        repeatMode = (repeatMode + 1) % 3;

        repeatButton.classList.toggle("active", repeatMode !== 0);

        showToast(
          ["Repeat off", "Repeat all", "Repeat one"][repeatMode]
        );
      });
    }

    const progress = $("#progress");

    if (progress) {
      progress.addEventListener("input", () => {
        if (audio.duration) {
          audio.currentTime =
            (Number(progress.value) / 100) * audio.duration;
        }
      });
    }

    const volume = $("#volume");

    if (volume) {
      volume.addEventListener("input", () => {
        audio.volume = Number(volume.value) / 100;
      });
    }

    audio.addEventListener("timeupdate", () => {
      if (!audio.duration) return;

      const percentage =
        (audio.currentTime / audio.duration) * 100;

      const progressBar = $("#progress");

      if (progressBar) progressBar.value = percentage;

      setText("#current-time", formatTime(audio.currentTime));
      setText("#duration", formatTime(audio.duration));
    });

    audio.addEventListener("play", () => {
      const button = $("#player-play");
      if (button) button.textContent = "Ⅱ";
    });

    audio.addEventListener("pause", () => {
      const button = $("#player-play");
      if (button) button.textContent = "▶";
    });

    audio.addEventListener("ended", () => {
      if (repeatMode === 2 && currentIndex >= 0) {
        playTrack(currentIndex);
      } else {
        nextTrack();
      }
    });

    audio.volume = 0.8;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "0:00";

    const minutes = Math.floor(seconds / 60);
    const remaining = Math.floor(seconds % 60);

    return `${minutes}:${String(remaining).padStart(2, "0")}`;
  }

  /* ---------------------------------------------------------
     ADD NAVIGATION ITEMS
  --------------------------------------------------------- */

  function addLibraryNavigation() {
    const sidebar =
      document.querySelector(".sidebar-nav") ||
      document.querySelector(".sidebar");

    if (!sidebar) return;

    const existing = sidebar.innerHTML;

    if (!existing.includes('data-view="albums"')) {
      const navigation = document.createElement("div");

      navigation.className = "msmi-extra-navigation";

      navigation.innerHTML = `
        <button class="nav-item" data-view="albums">
          <span>▣</span> Albums
        </button>

        <button class="nav-item" data-view="artists">
          <span>♬</span> Artists
        </button>
      `;

      sidebar.appendChild(navigation);
    }
  }

  /* ---------------------------------------------------------
     EXTRA STYLES
  --------------------------------------------------------- */

  function addStyles() {
    if ($("#msmi-app-styles")) return;

    const style = document.createElement("style");

    style.id = "msmi-app-styles";

    style.textContent = `
      .msmi-card-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
        gap: 20px;
        padding: 16px 0;
      }

      .msmi-album-card {
        border: 0;
        padding: 12px;
        text-align: left;
        border-radius: 14px;
        background: rgba(255,255,255,.045);
        color: inherit;
        cursor: pointer;
        transition: .2s ease;
        min-width: 0;
      }

      .msmi-album-card:hover {
        background: rgba(255,255,255,.10);
        transform: translateY(-3px);
      }

      .msmi-album-card img,
      .msmi-album-placeholder {
        display: block;
        width: 100%;
        aspect-ratio: 1;
        object-fit: cover;
        border-radius: 10px;
        margin-bottom: 12px;
      }

      .msmi-album-placeholder {
        display: grid;
        place-items: center;
        background: linear-gradient(135deg,#7d101d,#e52b43);
        color: white;
        font-size: 48px;
      }

      .msmi-card-title {
        font-weight: 700;
        font-size: 14px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .msmi-card-subtitle {
        font-size: 12px;
        opacity: .65;
        margin-top: 5px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .track-row {
        display: grid;
        grid-template-columns: minmax(180px, 2fr) minmax(100px, 1fr) 60px 35px 35px;
        align-items: center;
        gap: 12px;
      }

      .track-main {
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
      }

      .track-cover {
        width: 48px;
        height: 48px;
        object-fit: cover;
        border-radius: 7px;
      }

      .track-info {
        min-width: 0;
      }

      .track-title,
      .track-subtitle {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .track-title {
        font-weight: 600;
      }

      .track-subtitle,
      .track-album,
      .track-year {
        opacity: .65;
        font-size: 12px;
      }

      .track-favorite,
      .track-play {
        background: transparent;
        border: 0;
        color: inherit;
        cursor: pointer;
        font-size: 18px;
      }

      .track-row.playing .track-title {
        color: #f04b61;
      }

      .msmi-extra-navigation {
        display: grid;
        gap: 6px;
        margin-top: 8px;
      }

      .msmi-extra-navigation button {
        cursor: pointer;
      }

      @media(max-width:650px) {
        .track-row {
          grid-template-columns: minmax(0,1fr) 35px 35px;
        }

        .track-album,
        .track-year {
          display: none;
        }
      }
    `;

    document.head.appendChild(style);
  }

  /* ---------------------------------------------------------
     START APPLICATION
  --------------------------------------------------------- */

  function startApp() {
    if (!document.getElementById("audio-player")) {
      console.error("MSMI MUSIC: audio-player element is missing.");
      return;
    }

    addStyles();
    addLibraryNavigation();
    loadFavorites();
    bindEvents();

    scanLibrary();

    console.log("MSMI MUSIC application started.");
  }

  /*
   * auth.js should load this app only after successful login.
   * If this script is loaded after login, it starts immediately.
   */
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startApp, {
      once: true
    });
  } else {
    startApp();
  }

  window.MSMIMusic = {
    scanLibrary,
    playTrack,
    nextTrack,
    previousTrack,
    getAlbums,
    getArtists,
    getTracks: () => tracks
  };

})();
