
/* ==========================================================
   MSMI MUSIC — COMPLETE PLAYER
   Requires existing auth.js and Supabase tables:
   music_playlists, music_playlist_songs, music_song_requests
========================================================== */

(() => {
  "use strict";

  if (window.MSMI_APP_STARTED) return;
  window.MSMI_APP_STARTED = true;

  let config = window.MSMI_CONFIG || {};
  let owner = config.owner || "shekmohammedirfan";
  let repo = config.repo || "MSMIMUSIC";
  let branch = config.branch || "main";
  let folder = config.folder || "MSMI_SONG";

  let api = "";
  let raw = "";

  const supabase = window.MSMI_SUPABASE;
  const profile = window.MSMI_PROFILE || {
    id: "",
    username: sessionStorage.getItem("msmi-username") || "User",
    role: sessionStorage.getItem("msmi-role") || "user"
  };

  const isAdmin = profile.role === "admin";
  const audio = document.getElementById("audio-player");

  let tracks = [];
  let favorites = new Set();
  let playlists = [];
  let currentIndex = -1;
  let currentView = "all";
  let currentPlaylist = null;
  let activeQueue = null;
  let currentAlbum = null;
  let currentArtist = null;
  let shuffle = false;
  let repeat = 0;
  let scanning = false;
  let metadataPromise = null;
  let activeFilter = "all";
  let currentAdminTab = "accounts";
  let lastPlaybackSave = 0;

  const $ = (selector) => document.querySelector(selector);

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);

  function toast(message) {
    const el = $("#toast");
    if (!el) return console.log(message);

    el.textContent = message;
    el.classList.add("show");

    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), 3000);
  }

  function setText(selector, value) {
    const el = $(selector);
    if (el) el.textContent = value;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "0:00";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function makeURLs() {
    api = `https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;
    raw = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/`;
  }

  function fileURL(path) {
    return raw + path.split("/").map(encodeURIComponent).join("/");
  }

  function filenameTitle(filename) {
    return filename
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function pictureToDataURL(picture) {
    if (!picture?.data) return "";

    try {
      let bytes;
      const source = picture.data;

      if (source instanceof ArrayBuffer) {
        bytes = new Uint8Array(source);
      } else if (ArrayBuffer.isView(source)) {
        bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
      } else if (Array.isArray(source)) {
        bytes = Uint8Array.from(source);
      } else if (typeof source.length === "number") {
        bytes = Uint8Array.from(source);
      } else {
        return "";
      }

      if (!bytes.length) return "";

      const rawFormat = String(picture.format || "image/jpeg").toLowerCase();
      const mime = rawFormat.includes("/")
        ? rawFormat
        : rawFormat === "png" ? "image/png"
        : rawFormat === "webp" ? "image/webp"
        : rawFormat === "gif" ? "image/gif"
        : "image/jpeg";

      // Convert in small blocks to avoid argument/string limits on phones.
      let binary = "";
      const blockSize = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += blockSize) {
        const slice = bytes.subarray(offset, Math.min(offset + blockSize, bytes.length));
        binary += String.fromCharCode(...slice);
      }

      return `data:${mime};base64,${btoa(binary)}`;
    } catch (error) {
      console.warn("Artwork conversion failed", error);
      return "";
    }
  }

  /* ========================================================
     FAST METADATA READER
     First tries a partial HTTP Range download.
     Falls back to full download if the album tag is missing.
  ======================================================== */

  function loadTagReader() {
    if (window.jsmediatags) return Promise.resolve(true);
    if (metadataPromise) return metadataPromise;

    metadataPromise = new Promise(resolve => {
      const script = document.createElement("script");
      script.src =
        "https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js";

      script.onload = () => resolve(!!window.jsmediatags);
      script.onerror = () => resolve(false);

      document.head.appendChild(script);
    });

    return metadataPromise;
  }

  function parseTagFile(file, track) {
    return new Promise(resolve => {
      window.jsmediatags.read(file, {
        onSuccess(result) {
          const tags = result.tags || {};

          track.name = tags.title || track.name;
          track.artist = tags.artist || "Unknown Artist";
          track.album = tags.album || "Unknown Album";
          track.year = tags.year || "";
          track.trackNumber = tags.track || "";
          track.genre = tags.genre || "";

          // Keep any artwork already recovered if a later metadata pass
          // returns tags without a picture field.
          const embeddedPicture = tags.picture || tags.APIC || tags.cover || null;
          const imageData = pictureToDataURL(
            Array.isArray(embeddedPicture) ? embeddedPicture[0] : embeddedPicture
          );
          if (imageData) track.art = imageData;

          track.metadataLoaded = true;

          resolve(track);
        },

        onError(error) {
          track.metadataError = error?.info || error?.type || "Tag error";
          resolve(track);
        }
      });
    });
  }

  async function readMetadata(track) {
    try {
      // Read the first 4 MB first. ID3v2 tags normally live here.
      const partialResponse = await fetch(track.url, {
        headers: { Range: "bytes=0-4194303" },
        cache: "force-cache"
      });

      if (!partialResponse.ok) {
        throw new Error(`HTTP ${partialResponse.status}`);
      }

      const partialBlob = await partialResponse.blob();

      const partialFile = new File(
        [partialBlob],
        track.filename,
        { type: partialBlob.type || "audio/mpeg" }
      );

      await parseTagFile(partialFile, track);

      // Some tracks have a long ID3 tag or a large embedded cover image.
      // Retry a larger byte range when the first read found the album but
      // did not recover its picture. This avoids downloading every full song.
      if (track.album === "Unknown Album" || !track.art) {
        const retryEnd = Math.max(4194303, Math.min(
          8388607,
          Number(track.size || 8388608) - 1
        ));

        if (retryEnd > 4194303 && !track.art) {
          const retryResponse = await fetch(track.url, {
            headers: { Range: `bytes=0-${retryEnd}` },
            cache: "force-cache"
          });

          if (!retryResponse.ok) {
            throw new Error(`HTTP ${retryResponse.status}`);
          }

          const retryBlob = await retryResponse.blob();
          const retryFile = new File(
            [retryBlob],
            track.filename,
            { type: retryBlob.type || "audio/mpeg" }
          );
          await parseTagFile(retryFile, track);
        }

        // Full-file fallback only if the album tag is missing. Cover art
        // alone is not worth downloading every complete music file.
        if (track.album === "Unknown Album") {
          const fullResponse = await fetch(track.url, { cache: "force-cache" });
          if (!fullResponse.ok) throw new Error(`HTTP ${fullResponse.status}`);

          const fullBlob = await fullResponse.blob();
          const fullFile = new File(
            [fullBlob],
            track.filename,
            { type: fullBlob.type || "audio/mpeg" }
          );
          await parseTagFile(fullFile, track);
        }
      }

    } catch (error) {
      console.warn("Metadata issue:", track.filename, error);
      track.metadataError = error.message;
    }

    return track;
  }

  /* ========================================================
     LIBRARY SCAN
  ======================================================== */

  async function scanLibrary() {
    if (scanning) return;
    scanning = true;

    setText("#connection-status", "SCANNING MUSIC");

    try {
      makeURLs();

      const response = await fetch(api, { cache: "no-store" });
      if (!response.ok) throw new Error(`GitHub API ${response.status}`);

      const data = await response.json();
      const prefix = folder.replace(/^\/|\/$/g, "") + "/";

      const extensions = [
        "mp3", "wav", "flac", "m4a", "aac", "ogg", "oga", "opus"
      ];

      const files = (data.tree || []).filter(item => {
        if (item.type !== "blob" || !item.path.startsWith(prefix)) {
          return false;
        }

        const ext = item.path.split(".").pop().toLowerCase();
        return extensions.includes(ext);
      });

      tracks = files.map((file, index) => {
        const filename = file.path.split("/").pop();

        return {
          id: index,
          filename,
          size: Number(file.size || 0),
          path: file.path,
          url: fileURL(file.path),
          name: filenameTitle(filename),
          artist: "Unknown Artist",
          album: "Unknown Album",
          year: "",
          trackNumber: "",
          genre: "",
          format: filename.split(".").pop().toUpperCase(),
          art: "",
          metadataLoaded: false
        };
      });

      restorePlaybackState();
      renderTracks(tracks);
      updateCounts();

      if (!tracks.length) {
        setText("#connection-status", "NO MUSIC FOUND");
        return;
      }

      const available = await loadTagReader();

      if (!available) {
        throw new Error("Metadata library could not load.");
      }

      let completed = 0;
      const total = tracks.length;

      // Six parallel metadata reads instead of three.
      for (let i = 0; i < tracks.length; i += 6) {
        const batch = tracks.slice(i, i + 6);

        await Promise.all(batch.map(async track => {
          await readMetadata(track);
          completed++;

          setText(
            "#connection-status",
            `READING ${completed}/${total}`
          );
        }));

        if (currentView === "all") renderTracks(tracks);
        else if (currentView === "albums") renderAlbums();
        else if (currentView === "artists") renderArtists();
        updateNowPlayingDetails();
      }

      updateCounts();
      renderCurrentView();

      setText("#connection-status", "MUSIC LIBRARY READY");

      toast(`Loaded ${tracks.length} songs and ${getAlbums().length} albums`);

      console.log("MSMI MUSIC scan:", {
        songs: tracks.length,
        albums: getAlbums().length,
        metadata: tracks.filter(t => t.metadataLoaded).length,
        artwork: tracks.filter(t => t.art).length
      });

    } catch (error) {
      console.error("Library scan failed:", error);
      setText("#connection-status", "LIBRARY ERROR");
      toast(error.message || "Could not load music.");
    } finally {
      scanning = false;
    }
  }

  /* ========================================================
     ALBUMS AND ARTISTS
  ======================================================== */

  function getAlbums() {
    const map = new Map();

    tracks.forEach(track => {
      const name = track.album || "Unknown Album";
      const key = name.trim().toLowerCase();

      if (!map.has(key)) {
        map.set(key, {
          name,
          artist: track.artist,
          year: track.year,
          art: track.art,
          tracks: []
        });
      }

      const album = map.get(key);
      album.tracks.push(track);

      if (!album.art && track.art) album.art = track.art;
      if (!album.year && track.year) album.year = track.year;

      if (album.artist === "Unknown Artist" &&
          track.artist !== "Unknown Artist") {
        album.artist = track.artist;
      }
    });

    return [...map.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  function getArtists() {
    const map = new Map();

    tracks.forEach(track => {
      const name = track.artist || "Unknown Artist";
      const key = name.toLowerCase();

      if (!map.has(key)) {
        map.set(key, { name, art: track.art, tracks: [] });
      }

      const artist = map.get(key);
      artist.tracks.push(track);

      if (!artist.art && track.art) artist.art = track.art;
    });

    return [...map.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  function cover(track, className = "track-cover") {
    if (track?.art) {
      return `<img class="${className}" src="${track.art}"
        alt="${escapeHTML(track.album)}" loading="lazy">`;
    }

    return `<div class="${className} generated-cover">♫</div>`;
  }

  /* ========================================================
     DYNAMIC UI
  ======================================================== */

  function installUI() {
    const library = $("#library-section");

    if (library && !$("#now-playing-panel")) {
      library.insertAdjacentHTML("beforebegin", `
        <section class="now-playing-panel" id="now-playing-panel">
          <div class="now-playing-art">
            <div class="now-disc" id="now-disc">
              <div class="now-disc-cover" id="now-disc-cover">♫</div>
              <span class="now-disc-hole"></span>
            </div>
          </div>

          <div class="now-playing-details">
            <div class="eyebrow">NOW PLAYING · MSMI MUSIC</div>
            <h2 id="detail-title">Choose a song</h2>
            <p id="detail-artist">Artist information</p>
            <div class="detail-tags">
              <span id="detail-album">Album</span>
              <span id="detail-year">Year</span>
              <span id="detail-format">Format</span>
              <span id="detail-track">Track</span>
            </div>
            <p class="detail-genre" id="detail-genre">Genre information</p>
            <div class="detail-progress">
              <span id="detail-current">0:00</span>
              <div class="detail-progress-line">
                <div id="detail-progress-fill"></div>
              </div>
              <span id="detail-duration">0:00</span>
            </div>
          </div>
        </section>
      `);
    }

    const nav = $(".navigation");

    if (nav) {
      const items = [
        ["albums", "▣", "Albums"],
        ["artists", "♬", "Artists"],
        ["playlists", "▤", "My Playlists"],
        ["community", "◎", "Shared Playlists"]
      ];

      items.forEach(([view, icon, label]) => {
        if (nav.querySelector(`[data-view="${view}"]`)) return;

        nav.insertAdjacentHTML("beforeend", `
          <button class="nav-item" data-view="${view}">
            <span class="nav-symbol">${icon}</span>${label}
          </button>
        `);
      });

      if (isAdmin && !nav.querySelector('[data-view="admin"]')) {
        nav.insertAdjacentHTML("beforeend", `
          <button class="nav-item admin-nav" data-view="admin">
            <span class="nav-symbol">★</span>Admin Requests
          </button>
        `);
      }
    }

    if (!$("#msmi-modal")) {
      document.body.insertAdjacentHTML("beforeend", `
        <div class="msmi-modal hidden" id="msmi-modal">
          <div class="msmi-modal-card">
            <button class="msmi-modal-close" data-close-modal>×</button>
            <div id="msmi-modal-content"></div>
          </div>
        </div>
      `);
    }

    const topbar = $(".topbar");
    if (topbar && !$("#msmi-user-label")) {
      const userLabel = document.createElement("div");
      userLabel.className = "msmi-user-label";
      userLabel.id = "msmi-user-label";
      userLabel.textContent = `${profile.username}${isAdmin ? " · ADMIN" : ""}`;
      topbar.appendChild(userLabel);
    }
    if (topbar && !$("#msmi-logout")) {
      const logoutButton = document.createElement("button");
      logoutButton.type = "button";
      logoutButton.className = "logout-button";
      logoutButton.id = "msmi-logout";
      logoutButton.textContent = "Sign out";
      logoutButton.setAttribute("aria-label", "Sign out of MSMI MUSIC");
      topbar.appendChild(logoutButton);
    }

    if (!$("#expanded-player")) {
      document.body.insertAdjacentHTML("beforeend", `
        <section class="expanded-player hidden" id="expanded-player" aria-label="Expanded music player">
          <button class="expanded-close" id="expanded-close" aria-label="Close player">×</button>
          <div class="expanded-topline"><span>MSMI MUSIC</span><span>NOW PLAYING</span></div>
          <div class="expanded-layout">
            <div class="expanded-main">
              <div class="expanded-art-wrap"><div class="expanded-art" id="expanded-art">♫</div></div>
              <div class="expanded-track-info">
                <span class="eyebrow">LISTENING NOW</span>
                <h1 id="expanded-title">Choose a song</h1>
                <p id="expanded-artist">Your music starts here</p>
                <small id="expanded-album">Album information</small>
              </div>
              <div class="expanded-progress">
                <span id="expanded-current">0:00</span>
                <input id="expanded-progress" type="range" min="0" max="100" value="0" aria-label="Expanded playback progress">
                <span id="expanded-duration">0:00</span>
              </div>
              <div class="expanded-controls">
                <button id="expanded-shuffle" aria-label="Shuffle">⤨</button>
                <button id="expanded-previous" aria-label="Previous">|◀</button>
                <button id="expanded-play" class="expanded-play" aria-label="Play">▶</button>
                <button id="expanded-next" aria-label="Next">▶|</button>
                <button id="expanded-repeat" aria-label="Repeat">↻</button>
              </div>
            </div>
            <aside class="expanded-queue">
              <div class="queue-heading"><div><span class="eyebrow">UP NEXT</span><h2>Play queue</h2></div><span id="expanded-queue-count">0 songs</span></div>
              <div id="expanded-queue-list" class="expanded-queue-list"></div>
            </aside>
          </div>
        </section>
      `);
    }
  }

  function updateNowPlayingDetails() {
    const track = tracks[currentIndex];
    if (!track) return;

    setText("#detail-title", track.name);
    setText("#detail-artist", track.artist);
    setText("#now-title", track.name);
    setText("#now-artist", [track.artist, track.album].filter(Boolean).join(" · "));
    setText("#expanded-title", track.name);
    setText("#expanded-artist", track.artist || "Unknown Artist");
    setText("#expanded-album", track.album || "Unknown Album");
    setText("#detail-album", `ALBUM: ${track.album}`);
    setText("#detail-year", track.year ? `YEAR: ${track.year}` : "YEAR: —");
    setText("#detail-format", track.format);
    setText("#detail-track",
      track.trackNumber ? `TRACK: ${track.trackNumber}` : "TRACK: —");
    setText("#detail-genre",
      track.genre ? `GENRE: ${track.genre}` : "FEEL THE SOUND");

    const coverBox = $("#now-disc-cover");

    if (coverBox) {
      coverBox.innerHTML = track.art
        ? `<img src="${track.art}" alt="Album artwork">`
        : "♫";
    }

    const miniCover = $("#mini-cover");
    if (miniCover) miniCover.innerHTML = track.art
      ? `<img src="${track.art}" alt="Album artwork">` : "♫";
    const expandedArt = $("#expanded-art");
    if (expandedArt) expandedArt.innerHTML = track.art
      ? `<img src="${track.art}" alt="Album artwork">` : "♫";
    $("#player-favorite")?.classList.toggle("active", favorites.has(track.id));
    $("#now-disc")?.classList.toggle("disc-playing", !audio.paused);
    renderExpandedQueue();
  }

  /* ========================================================
     TRACK LIST AND SONG OPTIONS
  ======================================================== */

  function renderTracks(list) {
    const container = $("#track-list");
    if (!container) return;

    const empty = $("#empty-state");

    if (!list.length) {
      container.innerHTML = "";
      empty?.classList.remove("hidden");
      return;
    }

    empty?.classList.add("hidden");

    container.innerHTML = list.map(track => {
      const index = tracks.indexOf(track);

      return `
        <div class="track-row ${index === currentIndex ? "playing" : ""}"
             data-row="${index}">
          <span class="track-number">${String(index + 1).padStart(2, "0")}</span>

          <div class="track-title-cell">
            ${cover(track)}
            <div class="track-name">
              <strong>${escapeHTML(track.name)}</strong>
              <small>${escapeHTML(track.artist)} · ${escapeHTML(track.album)}</small>
            </div>
          </div>

          <span class="format-tag">${escapeHTML(track.format)}</span>
          <span class="quality">${track.year || "MSMI MUSIC"}</span>

          <button class="favorite-button ${favorites.has(track.id) ? "active" : ""}"
                  data-favorite="${track.id}" title="Favorite">
            ${favorites.has(track.id) ? "♥" : "♡"}
          </button>

          <button class="track-duration" data-play="${index}">▶</button>
          <button class="song-more" data-song-menu="${index}" title="More options">•••</button>
        </div>
      `;
    }).join("");

    setText("#track-count", String(list.length));
  }

  function showModal(html) {
    const modal = $("#msmi-modal");
    const content = $("#msmi-modal-content");

    if (!modal || !content) return;

    content.innerHTML = html;
    modal.classList.remove("hidden");
  }

  function closeModal() {
    $("#msmi-modal")?.classList.add("hidden");
  }

  function songOptions(index) {
    const track = tracks[index];
    if (!track) return;

    showModal(`
      <div class="eyebrow">SONG OPTIONS</div>
      <h2>${escapeHTML(track.name)}</h2>
      <p>${escapeHTML(track.artist)} · ${escapeHTML(track.album)}</p>

      <button class="msmi-action" data-add-song="${index}">
        ＋ Add to a playlist
      </button>

      <button class="msmi-action" data-create-from-song="${index}">
        ✚ Create playlist with this song
      </button>

      ${isAdmin ? `
        <button class="msmi-action" data-admin-create="${index}">
          ★ Add to an official admin playlist
        </button>
      ` : `
        <button class="msmi-action" data-request-song="${index}">
          ✉ Request this song / ask admin
        </button>
      `}
    `);
  }

  /* ========================================================
     PER-USER PLAYBACK RESTORE
  ======================================================== */
  function playbackStorageKey() {
    return `msmi-playback:${profile.id || profile.username || "guest"}`;
  }

  function savePlaybackState(force = false) {
    const track = tracks[currentIndex];
    if (!track) return;
    const now = Date.now();
    if (!force && now - lastPlaybackSave < 3500) return;
    lastPlaybackSave = now;
    try {
      localStorage.setItem(playbackStorageKey(), JSON.stringify({
        path: track.path,
        time: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
        savedAt: now
      }));
    } catch (error) {
      console.warn("Could not save playback position:", error);
    }
  }

  function restorePlaybackState() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(playbackStorageKey()) || "null");
    } catch { saved = null; }
    if (!saved?.path) return;

    const index = tracks.findIndex(track => track.path === saved.path);
    if (index < 0) return;

    currentIndex = index;
    audio.src = tracks[index].url;
    audio.load();

    const restorePosition = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const savedTime = Math.max(0, Number(saved.time) || 0);
        audio.currentTime = Math.min(savedTime, Math.max(0, audio.duration - 0.25));
      }
      updateNowPlayingDetails();
      updatePlayButton();
      highlightCurrentTrack();
      audio.removeEventListener("loadedmetadata", restorePosition);
    };
    audio.addEventListener("loadedmetadata", restorePosition);
    updateNowPlayingDetails();
    highlightCurrentTrack();
    setText("#connection-status", "LAST SESSION RESTORED");
  }

  /* ========================================================
     PLAYER CONTROLS — CORRECT HTML IDS
  ======================================================== */

  async function playTrack(index) {
    if (index < 0 || index >= tracks.length) return;

    const track = tracks[index];
    currentIndex = index;
    updateNowPlayingDetails();
    highlightCurrentTrack();

    if (audio.src !== track.url) {
      audio.src = track.url;
      audio.load();
    }

    try {
      await audio.play();
      updatePlayButton();
      updateNowPlayingDetails();
      highlightCurrentTrack();
      renderExpandedQueue();
    } catch (error) {
      console.error("Audio playback error:", error);
      toast("Unable to play this track. Check the audio file.");
    }
  }

  function updatePlayButton() {
    const button = $("#play-button");
    if (!button) return;

    button.textContent = audio.paused ? "▶" : "Ⅱ";
    button.title = audio.paused ? "Play" : "Pause";
    button.setAttribute("aria-label", audio.paused ? "Play" : "Pause");
    const expandedPlay = $("#expanded-play");
    if (expandedPlay) {
      expandedPlay.textContent = audio.paused ? "▶" : "Ⅱ";
      expandedPlay.setAttribute("aria-label", audio.paused ? "Play" : "Pause");
    }

    $("#now-disc")?.classList.toggle("disc-playing", !audio.paused);
  }

  async function togglePlay() {
    if (!audio.src) {
      if (tracks.length) await playTrack(0);
      return;
    }

    if (audio.paused) {
      try {
        await audio.play();
      } catch (error) {
        console.error(error);
        toast("Playback could not resume.");
      }
    } else {
      audio.pause();
    }

    updatePlayButton();
  }

  function queueIndexes() {
    return Array.isArray(activeQueue) && activeQueue.length
      ? activeQueue
      : tracks.map((_, index) => index);
  }

  function nextTrack() {
    const queue = queueIndexes();
    if (!queue.length) return;

    if (repeat === 2 && currentIndex >= 0) {
      playTrack(currentIndex);
      return;
    }

    const position = queue.indexOf(currentIndex);
    let nextPosition = shuffle
      ? Math.floor(Math.random() * queue.length)
      : position + 1;

    if (nextPosition >= queue.length) {
      if (repeat === 1) nextPosition = 0;
      else return;
    }

    playTrack(queue[nextPosition]);
  }

  function previousTrack() {
    if (!tracks.length) return;

    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }

    const queue = queueIndexes();
    let position = queue.indexOf(currentIndex);
    if (position < 0) position = 0;
    const previousPosition = (position - 1 + queue.length) % queue.length;
    playTrack(queue[previousPosition]);
  }

  function highlightCurrentTrack() {
    document.querySelectorAll("[data-row]").forEach(row => {
      row.classList.toggle(
        "playing",
        Number(row.dataset.row) === currentIndex
      );
    });
  }

  function openExpandedPlayer() {
    if (currentIndex < 0) {
      toast("Choose a song first.");
      return;
    }
    $("#expanded-player")?.classList.remove("hidden");
    document.body.classList.add("expanded-player-open");
    renderExpandedQueue();
  }

  function closeExpandedPlayer() {
    $("#expanded-player")?.classList.add("hidden");
    document.body.classList.remove("expanded-player-open");
  }

  function renderExpandedQueue() {
    const list = $("#expanded-queue-list");
    if (!list) return;
    const queue = queueIndexes();
    setText("#expanded-queue-count", `${queue.length} songs`);
    list.innerHTML = queue.map((index, position) => {
      const track = tracks[index];
      if (!track) return "";
      return `
        <button class="queue-track ${index === currentIndex ? "active" : ""}" data-queue-index="${index}">
          <span class="queue-number">${String(position + 1).padStart(2,"0")}</span>
          ${cover(track, "queue-cover")}
          <span class="queue-track-copy"><strong>${escapeHTML(track.name)}</strong><small>${escapeHTML(track.artist)}</small></span>
          <span class="queue-playing">${index === currentIndex ? "♫" : ""}</span>
        </button>
      `;
    }).join("") || '<p class="queue-empty">Your queue is empty.</p>';
  }

  /* ========================================================
     FAVORITES
  ======================================================== */

  function loadFavorites() {
    try {
      favorites = new Set(
        JSON.parse(localStorage.getItem("msmi-favorites") || "[]")
      );
    } catch {
      favorites = new Set();
    }
  }

  function toggleFavorite(id) {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);

    localStorage.setItem(
      "msmi-favorites",
      JSON.stringify([...favorites])
    );

    renderCurrentView();
  }

  /* ========================================================
     SUPABASE PLAYLISTS
  ======================================================== */

  async function loadPlaylists() {
    if (!supabase) {
      toast("Supabase session unavailable. Please sign in again.");
      return [];
    }

    const { data, error } = await supabase
      .from("music_playlists")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error(error);
      toast("Could not load playlists: " + error.message);
      return [];
    }

    playlists = data || [];
    return playlists;
  }

  async function createPlaylist(name, firstTrack = null, adminPlaylist = false) {
    const playlistName = String(name || "").trim();

    if (!playlistName) return;
    if (!supabase || !profile.id) {
      toast("Please sign in again.");
      return;
    }

    const { data, error } = await supabase
      .from("music_playlists")
      .insert({
        user_id: profile.id,
        username: profile.username,
        name: playlistName,
        is_public: true,
        is_admin_playlist: adminPlaylist && isAdmin
      })
      .select()
      .single();

    if (error) {
      console.error(error);
      toast("Playlist creation failed: " + error.message);
      return;
    }

    if (firstTrack) {
      await addTrackToPlaylist(data.id, firstTrack, false);
    }

    await loadPlaylists();
    toast("Playlist created successfully.");
    closeModal();
    changeView("playlists");
  }

  async function addTrackToPlaylist(playlistId, track, showMessage = true) {
    if (!track || !playlistId || !supabase) return false;

    const { data: lastSong, error: orderError } = await supabase
      .from("music_playlist_songs")
      .select("position")
      .eq("playlist_id", playlistId)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (orderError) {
      toast("Could not check playlist order: " + orderError.message);
      return false;
    }

    const nextPosition = Number(lastSong?.position || 0) + 1;
    const { error } = await supabase
      .from("music_playlist_songs")
      .insert({
        playlist_id: playlistId,
        song_path: track.path,
        song_title: track.name,
        artist: track.artist,
        album: track.album,
        artwork: track.art || "",
        position: nextPosition
      });

    if (error) {
      if (error.code === "23505") toast("This song is already in that playlist.");
      else {
        console.error(error);
        toast("Could not add song: " + error.message);
      }
      return false;
    }

    if (showMessage) toast("Song added to playlist.");
    return true;
  }



  async function choosePlaylist(track) {
    await loadPlaylists();

    const mine = playlists.filter(p =>
      p.user_id === profile.id
    );

    if (!mine.length) {
      showModal(`
        <h2>No playlists yet</h2>
        <p>Create a playlist first.</p>
        <button class="msmi-action" data-create-empty>
          Create playlist
        </button>
      `);
      return;
    }

    showModal(`
      <div class="eyebrow">ADD SONG</div>
      <h2>Choose a playlist</h2>
      ${mine.map(p => `
        <button class="msmi-action"
                data-pick-playlist="${p.id}">
          ${escapeHTML(p.name)}
        </button>
      `).join("")}
    `);

    window.MSMI_PENDING_TRACK = track;
  }

  async function renderPlaylistView(view) {
    await loadPlaylists();

    let selected = playlists;

    if (view === "playlists") {
      selected = playlists.filter(p => p.user_id === profile.id);
    }

    if (view === "community") {
      selected = playlists.filter(p => p.is_public);
    }

    const container = $("#track-list");
    if (!container) return;

    if (!selected.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No playlists yet</h3>
          <p>Create a playlist and share your music with everyone.</p>
          <button class="primary-button" id="create-playlist-button">
            CREATE PLAYLIST
          </button>
        </div>
      `;
      setText("#track-count", "0");
      return;
    }

    container.innerHTML = `
      <div class="msmi-playlist-grid">
        ${selected.map(p => `
          <button class="msmi-playlist-card"
                  data-open-playlist="${p.id}">
            <div class="playlist-art">♫</div>
            <strong>${escapeHTML(p.name)}</strong>
            <span>Created by ${escapeHTML(p.username)}</span>
            <small>${p.is_admin_playlist ? "★ OFFICIAL ADMIN PLAYLIST" : "SHARED PLAYLIST"}</small>
          </button>
        `).join("")}
      </div>
    `;

    setText("#track-count", String(selected.length));
  }

  async function openPlaylist(id) {
    const playlist = playlists.find(p => p.id === id);
    if (!playlist) return;

    const { data, error } = await supabase
      .from("music_playlist_songs")
      .select("*")
      .eq("playlist_id", id)
      .order("position", { ascending: true });

    if (error) {
      toast(error.message);
      return;
    }

    currentPlaylist = playlist;
    activeQueue = (data || []).map(song =>
      tracks.findIndex(track => track.path === song.song_path)
    ).filter(index => index >= 0);

    const container = $("#track-list");

    container.innerHTML = `
      <button class="back-collection" data-view="playlists">
        ← BACK TO PLAYLISTS
      </button>

      <div class="playlist-detail-head">
        <div class="playlist-art large">♫</div>
        <div class="playlist-detail-copy">
          <div class="eyebrow">PLAYLIST</div>
          <h2>${escapeHTML(playlist.name)}</h2>
          <p>Created by ${escapeHTML(playlist.username)}</p>
          <p>${data.length} songs</p>
          <div class="playlist-detail-actions">
            <button class="primary-button" data-play-playlist>▶ PLAY ALL</button>
            ${(playlist.user_id === profile.id || (isAdmin && playlist.is_admin_playlist))
              ? '<button class="text-button" data-add-to-open-playlist>＋ ADD SONGS</button>'
              : ""}
          </div>
        </div>
      </div>

      <div class="album-detail-list">
        ${data.map((song, index) => `
          <div class="simple-track" data-play-path="${escapeHTML(song.song_path)}">
            <span>${index + 1}</span>
            ${song.artwork
              ? `<img class="simple-cover" src="${song.artwork}">`
              : `<span class="simple-cover generated-cover">♫</span>`}
            <span>
              <strong>${escapeHTML(song.song_title)}</strong>
              <small>${escapeHTML(song.artist)} · ${escapeHTML(song.album)}</small>
            </span>
            <button data-play-path="${escapeHTML(song.song_path)}">▶</button>
          </div>
        `).join("")}
      </div>
    `;

    window.MSMI_CURRENT_PLAYLIST = playlist;
    window.MSMI_CURRENT_PLAYLIST_SONGS = data;
  }

  function renderPlaylistSongPicker(query = "") {
    const list = $("#playlist-song-picker-list");
    if (!list || !currentPlaylist) return;
    const term = String(query).trim().toLowerCase();
    const existing = new Set((window.MSMI_CURRENT_PLAYLIST_SONGS || []).map(song => song.song_path));
    const matches = tracks.filter(track => !term ||
      [track.name, track.artist, track.album, track.filename].join(" ").toLowerCase().includes(term));

    list.innerHTML = matches.map(track => {
      const index = tracks.indexOf(track);
      const added = existing.has(track.path);
      return `
        <div class="playlist-picker-row">
          ${cover(track, "playlist-picker-cover")}
          <span class="playlist-picker-copy">
            <strong>${escapeHTML(track.name)}</strong>
            <small>${escapeHTML(track.artist)} · ${escapeHTML(track.album)}</small>
          </span>
          <button class="playlist-picker-add" data-add-to-current-playlist="${index}" ${added ? "disabled" : ""}>
            ${added ? "Added" : "+ Add"}
          </button>
        </div>`;
    }).join("") || '<p class="queue-empty">No matching songs found.</p>';
    setText("#playlist-picker-count", `${matches.length} songs`);
  }

  function showPlaylistSongPicker() {
    if (!currentPlaylist) { toast("Open a playlist first."); return; }
    if (currentPlaylist.user_id !== profile.id && !(isAdmin && currentPlaylist.is_admin_playlist)) {
      toast("Only the playlist owner can add songs.");
      return;
    }
    showModal(`
      <div class="eyebrow">PLAYLIST LIBRARY</div>
      <h2>Add songs</h2>
      <p>Search your music library and add tracks to “${escapeHTML(currentPlaylist.name)}”.</p>
      <input id="playlist-song-search" class="playlist-song-search" type="search" placeholder="Search songs, artists or albums..." autocomplete="off">
      <div class="playlist-picker-toolbar"><span id="playlist-picker-count">0 songs</span><span>YOUR MUSIC LIBRARY</span></div>
      <div id="playlist-song-picker-list" class="playlist-song-picker-list"></div>
    `);
    renderPlaylistSongPicker("");
    $("#playlist-song-search")?.focus();
  }

  /* ========================================================
     SONG REQUESTS
  ======================================================== */

  async function sendSongRequest(track) {
    const name = track ? track.name : prompt("Enter the song name:");
    if (!name) return;

    const artist = track
      ? track.artist
      : (prompt("Enter artist name (optional):") || "");

    const { error } = await supabase
      .from("music_song_requests")
      .insert({
        user_id: profile.id,
        username: profile.username,
        song_name: name,
        artist_name: artist,
        status: "pending"
      });

    if (error) {
      console.error(error);
      toast("Request failed: " + error.message);
      return;
    }

    closeModal();
    toast("Your song request was sent to the admin.");
  }

  async function renderAdminRequests() {
    if (!isAdmin) { toast("Admin access required."); return; }
    const container = $("#track-list");
    if (!container) return;

    container.innerHTML = `
      <div class="admin-panel-head">
        <div>
          <div class="eyebrow">ADMIN CONTROL PANEL</div>
          <h2>Requests & approvals</h2>
          <p class="admin-owner-label">Logged in as ${escapeHTML(profile.username)} · ADMIN</p>
        </div>
        <span class="admin-panel-mark">MSMI ADMIN</span>
      </div>
      <div class="admin-tabs">
        <button class="admin-tab ${currentAdminTab === "accounts" ? "active" : ""}" data-admin-tab="accounts">Account requests</button>
        <button class="admin-tab ${currentAdminTab === "songs" ? "active" : ""}" data-admin-tab="songs">Song requests</button>
      </div>
      <div id="admin-request-content" class="admin-request-list">
        <div class="loading-state"><div class="loader"></div><p>Loading requests...</p></div>
      </div>`;

    const content = $("#admin-request-content");
    if (currentAdminTab === "accounts") {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, role, status")
        .eq("status", "pending");

      if (error) {
        content.innerHTML = `
          <div class="admin-empty-state">
            <h3>Account requests could not be loaded</h3>
            <p>${escapeHTML(error.message)}</p>
            <small>Run <strong>supabase_admin_approval.sql</strong> in Supabase SQL Editor to enable safe admin review of pending profiles.</small>
          </div>`;
        setText("#track-count", "—");
        return;
      }

      content.innerHTML = (data || []).map(request => `
        <article class="admin-request-card">
          <div class="admin-request-copy">
            <span class="admin-request-status pending">PENDING APPROVAL</span>
            <strong>${escapeHTML(request.username || "New user")}</strong>
            <p>New MSMI MUSIC account request</p>
            <small>Account ID · ${escapeHTML(String(request.id).slice(0, 8))}…</small>
          </div>
          <div class="admin-request-actions">
            <button class="approve-action" data-account-status="${escapeHTML(request.id)}" data-status="approved">✓ Accept</button>
            <button class="reject-action" data-account-status="${escapeHTML(request.id)}" data-status="rejected">✕ Reject</button>
          </div>
        </article>`
      ).join("") || `
        <div class="admin-empty-state">
          <div class="admin-empty-icon">✓</div>
          <h3>You're all caught up</h3>
          <p>There are no pending account requests.</p>
        </div>`;
      setText("#track-count", String(data?.length || 0));
      return;
    }

    const { data, error } = await supabase
      .from("music_song_requests")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      content.innerHTML = `<div class="admin-empty-state"><h3>Song requests unavailable</h3><p>${escapeHTML(error.message)}</p></div>`;
      return;
    }

    content.innerHTML = (data || []).map(request => `
      <article class="admin-request-card">
        <div class="admin-request-copy">
          <span class="admin-request-status ${escapeHTML(request.status)}">${escapeHTML(request.status)}</span>
          <strong>${escapeHTML(request.song_name)}</strong>
          <p>${escapeHTML(request.artist_name || "Artist not specified")}</p>
          <small>Requested by ${escapeHTML(request.username)}</small>
        </div>
        <div class="admin-request-actions">
          ${request.status === "pending" ? `
            <button class="approve-action" data-request-status="${escapeHTML(request.id)}" data-status="approved">✓ Accept</button>
            <button class="reject-action" data-request-status="${escapeHTML(request.id)}" data-status="rejected">✕ Reject</button>
          ` : ""}
          <button data-request-create="${escapeHTML(request.id)}">Create official playlist</button>
        </div>
      </article>`
    ).join("") || `<div class="admin-empty-state"><h3>No song requests</h3><p>Song requests from users will appear here.</p></div>`;
    setText("#track-count", String(data?.length || 0));
  }

  async function updateAccountRequest(id, status) {
    if (!isAdmin || !["approved", "rejected"].includes(status)) return;
    const { data, error } = await supabase
      .from("profiles")
      .update({ status })
      .eq("id", id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (error) { toast("Could not update account: " + error.message); return; }
    if (!data) {
      toast("This request is no longer pending. Refresh the list.");
      await renderAdminRequests();
      return;
    }
    toast(status === "approved" ? "Account approved. The user can now log in." : "Account rejected.");
    await renderAdminRequests();
  }



  async function updateRequest(id, status) {
    const { error } = await supabase
      .from("music_song_requests")
      .update({ status })
      .eq("id", id);

    if (error) {
      toast(error.message);
      return;
    }

    toast(`Request ${status}.`);
    renderAdminRequests();
  }

  async function createAdminPlaylistFromRequest(id) {
    const { data, error } = await supabase
      .from("music_song_requests")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !data) {
      toast(error?.message || "Request not found.");
      return;
    }

    const matching = tracks.find(t =>
      t.name.toLowerCase() === data.song_name.toLowerCase()
    );

    const name = prompt(
      "Enter the official admin playlist name:",
      `${data.song_name} - MSMI Official`
    );

    if (!name) return;

    await createPlaylist(name, matching || null, true);

    if (!matching) {
      toast("Playlist created. Add the requested song after uploading it to the music library.");
    }

    await supabase
      .from("music_song_requests")
      .update({ status: "approved" })
      .eq("id", id);
  }

  /* ========================================================
     ALBUM / ARTIST / MAIN VIEWS
  ======================================================== */

  function renderAlbums() {
    const container = $("#track-list");
    const albums = getAlbums();

    container.innerHTML = `
      <div class="msmi-collection-grid">
        ${albums.map((album, i) => `
          <button class="msmi-collection-card album-image-card" data-album-index="${i}">
            ${album.art
              ? `<img class="album-cover-image" src="${album.art}" alt="${escapeHTML(album.name)} cover art" loading="lazy" decoding="async">`
              : `<div class="collection-placeholder album-cover-fallback"><span>♫</span><small>${escapeHTML(album.name.slice(0, 28))}</small></div>`}
            <strong>${escapeHTML(album.name)}</strong>
            <span>${escapeHTML(album.artist)}</span>
            <small>${album.tracks.length} SONGS · ${escapeHTML(album.year)}</small>
          </button>
        `).join("")}
      </div>
    `;

    setText("#track-count", String(albums.length));
  }

  function renderArtists() {
    const container = $("#track-list");
    const artists = getArtists();

    container.innerHTML = `
      <div class="msmi-collection-grid">
        ${artists.map((artist, i) => `
          <button class="msmi-collection-card artist-card"
                  data-artist-index="${i}">
            ${artist.art
              ? `<img src="${artist.art}" alt="">`
              : `<div class="collection-placeholder">♫</div>`}
            <strong>${escapeHTML(artist.name)}</strong>
            <small>${artist.tracks.length} SONGS</small>
          </button>
        `).join("")}
      </div>
    `;

    setText("#track-count", String(artists.length));
  }

  function renderCurrentView() {
    if (currentView === "albums") return renderAlbums();
    if (currentView === "artists") return renderArtists();

    if (currentView === "playlists" || currentView === "community") {
      return renderPlaylistView(currentView);
    }

    if (currentView === "admin") return renderAdminRequests();

    if (currentView === "favorites") {
      return renderTracks(tracks.filter(t => favorites.has(t.id)));
    }

    if (currentView === "album-detail" && currentAlbum) {
      return renderTracks(currentAlbum.tracks);
    }

    if (currentView === "artist-detail" && currentArtist) {
      return renderTracks(currentArtist.tracks);
    }

    if (currentView === "search") return;

    let list = [...tracks];

    if (activeFilter === "mp3") {
      list = list.filter(t => t.format === "MP3");
    } else if (activeFilter === "lossless") {
      list = list.filter(t => ["FLAC", "WAV"].includes(t.format));
    }

    renderTracks(list);
  }

  function changeView(view) {
    currentView = view;
    if (view !== "playlists" && view !== "community") activeQueue = null;
    currentAlbum = null;
    currentArtist = null;
    currentPlaylist = null;

    const titles = {
      all: "All Tracks",
      favorites: "Favorites",
      albums: "Albums",
      artists: "Artists",
      playlists: "My Playlists",
      community: "Shared Playlists",
      admin: "Admin Requests"
    };

    setText("#view-title", titles[view] || "Music");

    document.querySelectorAll(".nav-item").forEach(item => {
      item.classList.toggle("active", item.dataset.view === view);
    });

    renderCurrentView();
  }

  function updateCounts() {
    setText("#sidebar-count", `${tracks.length} songs`);
    setText("#track-count", String(tracks.length));
  }

  /* ========================================================
     SETTINGS
  ======================================================== */

  function openSettings() {
    $("#repo-owner").value = owner;
    $("#repo-name").value = repo;
    $("#repo-branch").value = branch;
    $("#repo-folder").value = folder;

    $("#settings-modal")?.classList.remove("hidden");
  }

  function saveSettings() {
    owner = $("#repo-owner").value.trim();
    repo = $("#repo-name").value.trim();
    branch = $("#repo-branch").value.trim() || "main";
    folder = $("#repo-folder").value.trim() || "MSMI_SONG";

    localStorage.setItem("msmi-music-settings", JSON.stringify({
      owner, repo, branch, folder
    }));

    $("#settings-modal")?.classList.add("hidden");
    scanLibrary();
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(
        localStorage.getItem("msmi-music-settings") || "{}"
      );

      owner = saved.owner || owner;
      repo = saved.repo || repo;
      branch = saved.branch || branch;
      folder = saved.folder || folder;
    } catch {}
  }

  /* ========================================================
     EVENT BINDING
  ======================================================== */

  function bindEvents() {
    // Album and artist artwork can fail if an embedded picture is malformed.
    document.addEventListener("error", event => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) return;
      if (image.classList.contains("album-cover-image")) {
        const fallback = document.createElement("div");
        fallback.className = "collection-placeholder album-cover-fallback";
        fallback.innerHTML = "<span>♫</span><small>MSMI MUSIC</small>";
        image.replaceWith(fallback);
      }
    }, true);

    // Main document click delegation.
    document.addEventListener("click", async event => {
      const target = event.target;

      if (target.closest("[data-close-modal]")) {
        closeModal();
        return;
      }

      if (target.closest("#msmi-logout")) {
        if (typeof window.MSMI_LOGOUT === "function") await window.MSMI_LOGOUT();
        else toast("Logout is not available. Refresh and try again.");
        return;
      }

      const adminTab = target.closest("[data-admin-tab]");
      if (adminTab && isAdmin) {
        currentAdminTab = adminTab.dataset.adminTab === "songs" ? "songs" : "accounts";
        await renderAdminRequests();
        return;
      }

      if (target.closest("[data-add-to-open-playlist]")) {
        showPlaylistSongPicker();
        return;
      }

      if (target.closest("[data-play-playlist]")) {
        const queue = queueIndexes();
        if (queue.length) await playTrack(queue[0]);
        else toast("This playlist has no playable songs yet.");
        return;
      }

      const addToCurrent = target.closest("[data-add-to-current-playlist]");
      if (addToCurrent) {
        const track = tracks[Number(addToCurrent.dataset.addToCurrentPlaylist)];
        if (!currentPlaylist || !track) return;
        const added = await addTrackToPlaylist(currentPlaylist.id, track, false);
        if (added) {
          const { data, error } = await supabase
            .from("music_playlist_songs")
            .select("*")
            .eq("playlist_id", currentPlaylist.id)
            .order("position", { ascending: true });
          if (!error) {
            window.MSMI_CURRENT_PLAYLIST_SONGS = data || [];
            renderPlaylistSongPicker($("#playlist-song-search")?.value || "");
            toast("Song added to playlist.");
          }
        }
        return;
      }

      const playlistPlay = target.closest("[data-play-path]");
      if (playlistPlay) {
        const index = tracks.findIndex(track => track.path === playlistPlay.dataset.playPath);
        if (index >= 0) {
          if (currentPlaylist) {
            const songs = window.MSMI_CURRENT_PLAYLIST_SONGS || [];
            activeQueue = songs.map(song =>
              tracks.findIndex(track => track.path === song.song_path)
            ).filter(i => i >= 0);
          }
          await playTrack(index);
        } else {
          toast("This song is not in the current library. Refresh the library.");
        }
        return;
      }

      const play = target.closest("[data-play]");
      if (play) {
        await playTrack(Number(play.dataset.play));
        return;
      }

      const favorite = target.closest("[data-favorite]");
      if (favorite) {
        toggleFavorite(Number(favorite.dataset.favorite));
        return;
      }

      const menu = target.closest("[data-song-menu]");
      if (menu) {
        songOptions(Number(menu.dataset.songMenu));
        return;
      }

      const trackRow = target.closest(".track-row");
      if (trackRow && !target.closest("button, a, input")) {
        await playTrack(Number(trackRow.dataset.row));
        return;
      }

      const add = target.closest("[data-add-song]");
      if (add) {
        await choosePlaylist(tracks[Number(add.dataset.addSong)]);
        return;
      }

      const createFromSong = target.closest("[data-create-from-song]");
      if (createFromSong) {
        const track = tracks[Number(createFromSong.dataset.createFromSong)];
        const name = prompt("Enter playlist name:", `${track.name} Mix`);
        if (name) await createPlaylist(name, track, false);
        return;
      }

      const adminCreate = target.closest("[data-admin-create]");
      if (adminCreate && isAdmin) {
        const track = tracks[Number(adminCreate.dataset.adminCreate)];
        const name = prompt("Official admin playlist name:", "MSMI Official Mix");
        if (name) await createPlaylist(name, track, true);
        return;
      }

      const request = target.closest("[data-request-song]");
      if (request) {
        await sendSongRequest(tracks[Number(request.dataset.requestSong)]);
        return;
      }

      const pick = target.closest("[data-pick-playlist]");
      if (pick) {
        await addTrackToPlaylist(
          pick.dataset.pickPlaylist,
          window.MSMI_PENDING_TRACK
        );
        closeModal();
        return;
      }

      if (target.closest("[data-create-empty]") ||
          target.closest("#create-playlist-button")) {
        const name = prompt("Enter your new playlist name:");
        if (name) await createPlaylist(name);
        return;
      }

      const open = target.closest("[data-open-playlist]");
      if (open) {
        await openPlaylist(open.dataset.openPlaylist);
        return;
      }

      const albumButton = target.closest("[data-album-index]");
      if (albumButton) {
        currentAlbum = getAlbums()[Number(albumButton.dataset.albumIndex)];
        currentView = "album-detail";
        setText("#view-title", currentAlbum.name);
        renderTracks(currentAlbum.tracks);
        return;
      }

      const artistButton = target.closest("[data-artist-index]");
      if (artistButton) {
        currentArtist = getArtists()[Number(artistButton.dataset.artistIndex)];
        currentView = "artist-detail";
        setText("#view-title", currentArtist.name);
        renderTracks(currentArtist.tracks);
        return;
      }

      const accountStatus = target.closest("[data-account-status]");
      if (accountStatus && isAdmin) {
        await updateAccountRequest(accountStatus.dataset.accountStatus, accountStatus.dataset.status);
        return;
      }

      const requestStatus = target.closest("[data-request-status]");
      if (requestStatus && isAdmin) {
        await updateRequest(
          requestStatus.dataset.requestStatus,
          requestStatus.dataset.status
        );
        return;
      }

      const requestCreate = target.closest("[data-request-create]");
      if (requestCreate && isAdmin) {
        await createAdminPlaylistFromRequest(
          requestCreate.dataset.requestCreate
        );
        return;
      }

      const nav = target.closest("[data-view]");
      if (nav) {
        changeView(nav.dataset.view);
        return;
      }

      if (target.closest("#settings-open")) openSettings();
      if (target.closest("#settings-close")) {
        $("#settings-modal")?.classList.add("hidden");
      }
      if (target.closest("#settings-save")) saveSettings();
      if (target.closest("#refresh-button") ||
          target.closest("#empty-refresh")) scanLibrary();

      if (target.closest("#explore-button")) {
        $("#library-section")?.scrollIntoView({ behavior: "smooth" });
      }

      if (target.closest("#player-favorite") && currentIndex >= 0) {
        toggleFavorite(tracks[currentIndex].id);
      }

      if (target.closest(".now-playing") && !target.closest("button")) {
        openExpandedPlayer();
      }
      if (target.closest("#expanded-close")) closeExpandedPlayer();
      if (target.closest("#expanded-play")) togglePlay();
      if (target.closest("#expanded-next")) nextTrack();
      if (target.closest("#expanded-previous")) previousTrack();
      if (target.closest("#expanded-shuffle")) {
        shuffle = !shuffle;
        $("#shuffle-button")?.classList.toggle("active", shuffle);
        $("#expanded-shuffle")?.classList.toggle("active", shuffle);
      }
      if (target.closest("#expanded-repeat")) {
        repeat = (repeat + 1) % 3;
        $("#repeat-button")?.classList.toggle("active", repeat !== 0);
        $("#expanded-repeat").textContent = repeat === 2 ? "↻¹" : "↻";
      }
      const queueSong = target.closest("[data-queue-index]");
      if (queueSong) playTrack(Number(queueSong.dataset.queueIndex));
    });

    document.addEventListener("input", event => {
      if (event.target?.id === "playlist-song-search") renderPlaylistSongPicker(event.target.value);
    });

    // Expanded player is a full-screen view of the same audio element.
    $("#expanded-progress")?.addEventListener("input", event => {
      if (audio.duration) audio.currentTime = Number(event.target.value) / 100 * audio.duration;
    });
    $("#expanded-player")?.addEventListener("click", event => {
      if (event.target.id === "expanded-player") closeExpandedPlayer();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeExpandedPlayer();
    });

    // Actual player control IDs from your index.html.
    $("#play-button")?.addEventListener("click", togglePlay);

    $("#next-button")?.addEventListener("click", nextTrack);
    $("#previous-button")?.addEventListener("click", previousTrack);

    $("#shuffle-button")?.addEventListener("click", () => {
      shuffle = !shuffle;
      $("#shuffle-button").classList.toggle("active", shuffle);
      toast(shuffle ? "Shuffle enabled" : "Shuffle disabled");
    });

    $("#repeat-button")?.addEventListener("click", () => {
      repeat = (repeat + 1) % 3;
      $("#repeat-button").classList.toggle("active", repeat !== 0);
      $("#repeat-button").textContent = repeat === 2 ? "↻¹" : "↻";
      toast(["Repeat off", "Repeat all", "Repeat one"][repeat]);
    });

    $("#progress")?.addEventListener("input", event => {
      if (audio.duration) {
        audio.currentTime =
          Number(event.target.value) / 100 * audio.duration;
      }
    });

    $("#volume")?.addEventListener("input", event => {
      audio.volume = Number(event.target.value);
    });

    $("#search")?.addEventListener("input", event => {
      const query = event.target.value.trim().toLowerCase();

      currentView = "search";

      const results = tracks.filter(track =>
        [track.name, track.artist, track.album, track.year]
          .join(" ").toLowerCase().includes(query)
      );

      renderTracks(results);
      setText("#view-title", query ? "Search Results" : "All Tracks");
    });

    document.querySelectorAll("[data-filter]").forEach(button => {
      button.addEventListener("click", () => {
        activeFilter = button.dataset.filter;

        document.querySelectorAll("[data-filter]").forEach(item =>
          item.classList.toggle("active", item === button)
        );

        currentView = "all";
        renderCurrentView();
      });
    });

    audio.addEventListener("play", () => {
      updatePlayButton();
      updateNowPlayingDetails();
    });
    audio.addEventListener("pause", () => {
      updatePlayButton();
      savePlaybackState(true);
    });

    audio.addEventListener("loadedmetadata", () => {
      setText("#duration", formatTime(audio.duration));
      setText("#detail-duration", formatTime(audio.duration));
      setText("#expanded-duration", formatTime(audio.duration));
    });

    audio.addEventListener("timeupdate", () => {
      const percent = audio.duration
        ? audio.currentTime / audio.duration * 100
        : 0;

      if ($("#progress")) $("#progress").value = percent;
      if ($("#expanded-progress")) $("#expanded-progress").value = percent;
      setText("#expanded-current", formatTime(audio.currentTime));

      if ($("#detail-progress-fill")) {
        $("#detail-progress-fill").style.width = `${percent}%`;
      }

      setText("#current-time", formatTime(audio.currentTime));
      setText("#detail-current", formatTime(audio.currentTime));
      savePlaybackState(false);
    });

    audio.addEventListener("ended", () => {
      savePlaybackState(true);
      nextTrack();
    });
    window.addEventListener("beforeunload", () => savePlaybackState(true));

    audio.addEventListener("error", () => {
      console.error("Audio element error", audio.error);
      toast("Audio file could not be played.");
    });

    $("#settings-modal")?.addEventListener("click", event => {
      if (event.target.id === "settings-modal") {
        $("#settings-modal").classList.add("hidden");
      }
    });
  }

  /* ========================================================
     START
  ======================================================== */

  function applyResponsiveMode() {
    const phone = window.matchMedia("(max-width: 760px)").matches;
    const landscape = window.matchMedia("(orientation: landscape)").matches;
    document.documentElement.dataset.device = phone ? "phone" : "desktop";
    document.documentElement.dataset.orientation = landscape ? "landscape" : "portrait";
  }

  function start() {
    if (!audio) {
      console.error("Missing #audio-player in index.html");
      return;
    }

    loadSettings();
    loadFavorites();
    installUI();
    bindEvents();
    applyResponsiveMode();
    window.addEventListener("resize", applyResponsiveMode, { passive: true });
    window.addEventListener("orientationchange", applyResponsiveMode, { passive: true });

    audio.volume = Number($("#volume")?.value ?? 0.8);

    setText("#connection-status", "CONNECTED");
    setText("#msmi-user-label",
      `${profile.username}${isAdmin ? " · ADMIN" : ""}`);

    scanLibrary();

    console.log("MSMI MUSIC started:", {
      username: profile.username,
      role: profile.role,
      admin: isAdmin,
      supabaseConnected: !!supabase
    });
  }

  window.MSMIMusic = {
    scanLibrary,
    playTrack,
    changeView,
    getAlbums,
    getArtists,
    getTracks: () => tracks
  };

  start();

})();
