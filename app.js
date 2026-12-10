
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

  // Public, guest-only player: no account client or login session is used.
  const supabase = null;
  const profile = { id: "", username: "Listener", role: "user" };

  const isAdmin = profile.role === "admin";
  const audio = document.getElementById("audio-player");
  // The Android WebView streams cross-origin GitHub audio directly through
  // its native media pipeline. Routing it through Web Audio can mute playback
  // when the source's CORS response is not exposed to the Web Audio graph.
  const IS_ANDROID_APP = /MSMIMUSICAndroid\//i.test(navigator.userAgent || "");

  let tracks = [];
  let albumGroupRows = [];
  let albumGroupSchemaWarningShown = false;
  let favorites = new Set();
  let playlists = [];
  let currentIndex = -1;
  let recentSongPaths = [];
  let currentView = "all";
  let discoverLayout = "albums";
  let discoverSort = "added-desc";
  const viewHistory = [];
  let activeLyrics = [];
  let activeLyricsMode = "none";
  let lyricsTrackPath = "";
  const lyricsCache = new Map();
  const lyricsInFlight = new Map();
  const LYRICS_DB_NAME = "MSMIMusicLyrics";
  const LYRICS_DB_VERSION = 1;
  const LYRICS_STORE_NAME = "records";
  const LYRICS_CACHE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;
  const LYRICS_NOT_FOUND_TTL = 45 * 60 * 1000;
  let lyricsDBPromise = null;
  let lastLyricsRequestAt = 0;
  let albumLayout = "grid";
  let currentPlaylist = null;
  let activeQueue = null;
  let activeQueueSource = null;
  let queuePointerStart = null;
  let currentAlbum = null;
  let currentArtist = null;
  let shuffle = false;
  let repeat = 0;
  let scanning = false;
  let skipMetadataScan = false;
  let metadataPromise = null;
  let metadataDBPromise = null;
  const metadataJobs = new Map();
  let activeFilter = "all";
  let currentAdminTab = "accounts";
  let lastPlaybackSave = 0;
  let audioContext = null;
  let audioSourceNode = null;
  let audioFilters = null;
  let audioAnalyser = null;
  let visualizerFrame = 0;
  let lastVisualizerFrameAt = 0;
  let audioPreset = "studio";
  const selectedTracks = new Set();
  const playlistPickerSelected = new Set();
  const relatedHistory = new Set();
  let multiSelectMode = false;
  let downloadBusy = false;
  const offlineObjectURLs = new Map();
  const offlineDownloadedPaths = new Set();
  const downloadingTracks = new Set();
  const downloadProgress = new Map();
  let offlineStatusReady = false;
  let offlineStatusPromise = null;
  let metadataReadCount = 0;
  let metadataReadTotal = 0;
  let backgroundRefreshBusy = false;
  let lastBackgroundRefreshAt = 0;
  const OFFLINE_DB = "MSMIMusicOffline";
  const OFFLINE_STORE = "audio";
  let offlineDBPromise = null;
  let pendingResumeTime = 0;
  let lastAndroidMediaSyncAt = 0;

  const $ = (selector) => document.querySelector(selector);

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);

  function showLoading(message = "Please wait...") {
    // No blocking loading animation in the Android app.
    if (IS_ANDROID_APP) return;
    const overlay = $("#msmi-loading");
    if (!overlay) return;
    setText("#msmi-loading-text", message);
    overlay.classList.add("visible");
    overlay.setAttribute("aria-hidden", "false");
  }

  function hideLoading() {
    const overlay = $("#msmi-loading");
    if (!overlay) return;
    overlay.classList.remove("visible");
    overlay.setAttribute("aria-hidden", "true");
  }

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

  const AUDIO_PRESETS = {
    original: { label: "Original", bass: 0, mids: 0, presence: 0, treble: 0 },
    balanced: { label: "Balanced", bass: 0.5, mids: 0.3, presence: 0.6, treble: 0.6 },
    bass: { label: "Bass boost", bass: 2.4, mids: 0.2, presence: 0.4, treble: 0.5 },
    vocal: { label: "Vocal clarity", bass: -1.0, mids: 0.5, presence: 2.0, treble: 0.7 },
    bright: { label: "Bright", bass: 0.0, mids: 0.5, presence: 1.0, treble: 1.5 },
    studio: { label: "Studio clarity", bass: 0.6, mids: 0.5, presence: 1.2, treble: 0.7 }
  };

  function setAudioPreset(name, notify = false) {
    audioPreset = Object.prototype.hasOwnProperty.call(AUDIO_PRESETS, name)
      ? name
      : "original";
    const preset = AUDIO_PRESETS[audioPreset];

    if (audioFilters) {
      audioFilters.bass.gain.setTargetAtTime(preset.bass, audioContext.currentTime, 0.06);
      audioFilters.mids.gain.setTargetAtTime(preset.mids, audioContext.currentTime, 0.06);
      audioFilters.presence.gain.setTargetAtTime(preset.presence, audioContext.currentTime, 0.06);
      audioFilters.treble.gain.setTargetAtTime(preset.treble, audioContext.currentTime, 0.06);
    }

    const selector = $("#audio-preset");
    if (selector) selector.value = audioPreset;

    setText(
      "#audio-quality-status",
      audioPreset === "original"
        ? "Original file playback · no EQ applied"
        : `${preset.label} EQ active · original source retained`
    );

    try { localStorage.setItem("msmi-audio-preset", audioPreset); } catch {}
    if (notify) toast(`${preset.label} audio profile selected.`);
  }

  function ensureAudioProcessing() {
    if (audioSourceNode) return true;

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      setText("#audio-quality-status", "Audio EQ is not supported by this browser.");
      return false;
    }

    try {
      // CORS is set before the first audio URL is assigned so the media
      // element can safely feed the Web Audio processing graph.
      audio.crossOrigin = "anonymous";
      audioContext = new AudioContextClass();
      audioSourceNode = audioContext.createMediaElementSource(audio);

      const bass = audioContext.createBiquadFilter();
      bass.type = "lowshelf";
      bass.frequency.value = 120;

      const mids = audioContext.createBiquadFilter();
      mids.type = "peaking";
      mids.frequency.value = 1100;
      mids.Q.value = 0.85;

      const presence = audioContext.createBiquadFilter();
      presence.type = "peaking";
      presence.frequency.value = 2800;
      presence.Q.value = 1.05;

      const treble = audioContext.createBiquadFilter();
      treble.type = "highshelf";
      treble.frequency.value = 8200;

      const compressor = audioContext.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 18;
      compressor.ratio.value = 2.2;
      compressor.attack.value = 0.006;
      compressor.release.value = 0.22;

      const headroom = audioContext.createGain();
      headroom.gain.value = 0.88;

      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.84;
      analyser.minDecibels = -72;
      analyser.maxDecibels = -12;

      audioSourceNode.connect(bass);
      bass.connect(mids);
      mids.connect(presence);
      presence.connect(treble);
      treble.connect(compressor);
      compressor.connect(headroom);
      headroom.connect(analyser);
      analyser.connect(audioContext.destination);

      audioAnalyser = analyser;
      audioFilters = { bass, mids, presence, treble, compressor, headroom };
      setAudioPreset(audioPreset);
      return true;
    } catch (error) {
      console.warn("MSMIMUSIC audio enhancer could not start:", error);
      // If the graph was partially created, retain a direct output path rather
      // than leaving the media element disconnected.
      try { if (audioSourceNode && audioContext) audioSourceNode.connect(audioContext.destination); } catch {}
      setText("#audio-quality-status", "Studio EQ unavailable · playing the original audio.");
      return false;
    }
  }

  async function resumeAudioProcessing() {
    if (!audioContext || audioContext.state === "running") return;
    try {
      await audioContext.resume();
    } catch (error) {
      console.warn("Audio context resume was blocked:", error);
    }
  }

  function makeURLs() {
    api = `https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;
    raw = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/`;
  }

  async function fetchGitHubMusicFolderFiles() {
    const extensions = new Set(["mp3", "wav", "flac", "m4a", "aac", "ogg", "oga", "opus"]);
    let root = String(folder || "");
    while (root.startsWith("/")) root = root.slice(1);
    while (root.endsWith("/")) root = root.slice(0, -1);
    if (!root) throw new Error("Choose a music folder in Settings.");
    const pending = [root];
    const visited = new Set();
    const files = [];
    while (pending.length) {
      const folderPath = pending.shift();
      if (visited.has(folderPath)) continue;
      visited.add(folderPath);
      const encoded = folderPath.split("/").map(encodeURIComponent).join("/");
      const url = "https://api.github.com/repos/" + owner + "/" + repo +
        "/contents/" + encoded + "?ref=" + encodeURIComponent(branch);
      const response = await fetch(url, { cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
      if (!response.ok) throw new Error("GitHub music folder request failed (HTTP " + response.status + ").");
      const entries = await response.json();
      if (!Array.isArray(entries)) throw new Error("GitHub returned an unexpected music folder response.");
      for (const entry of entries) {
        if (entry.type === "dir" && entry.path) {
          pending.push(entry.path);
          continue;
        }
        if (entry.type !== "file" || !entry.path) continue;
        const extension = entry.path.split(".").pop().toLowerCase();
        if (!extensions.has(extension)) continue;
        files.push({ path: entry.path, size: Number(entry.size || 0), sha: entry.sha || "" });
      }
    }
    return files;
  }


  function fileURL(path) {
    const safeBranch = encodeURIComponent(branch);
    const safePath = String(path || "").split("/").map(encodeURIComponent).join("/");
    return "https://cdn.jsdelivr.net/gh/" + owner + "/" + repo + "@" + safeBranch + "/" + safePath;
  }

  function githubRawFileURL(track) {
    if (track?.storagePath) return null;
    const safePath = String(track?.path || "").split("/").map(encodeURIComponent).join("/");
    return raw + safePath;
  }

  function cdnFileURL(track) {
    if (track?.storagePath) return null;
    const safeBranch = encodeURIComponent(branch);
    const safePath = String(track?.path || "").split("/").map(encodeURIComponent).join("/");
    return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${safeBranch}/${safePath}`;
  }

  function uploadedSongToTrack(row) {
    const audioURL = supabase.storage.from("msmi-music").getPublicUrl(row.storage_path).data.publicUrl;
    const artworkURL = row.artwork_path ? supabase.storage.from("msmi-music").getPublicUrl(row.artwork_path).data.publicUrl : "";
    const filename = String(row.storage_path || "").split("/").pop() || row.title || "MSMI Upload";
    return {
      id: "uploaded-" + row.id, filename, size: Number(row.file_size || 0), sha: "",
      path: "uploaded:" + row.id, url: audioURL, storagePath: row.storage_path,
      artworkPath: row.artwork_path || "", uploadedSongId: row.id,
      name: row.title || filenameTitle(filename), artist: row.artist || "Unknown Artist",
      album: row.album || "MSMI Uploads", year: "", trackNumber: "", genre: "",
      format: filename.split(".").pop().toUpperCase(), art: artworkURL,
      metadataLoaded: true, metadataCached: true, source: "supabase",
      addedAt: row.created_at ? Date.parse(row.created_at) || 0 : 0
    };
  }

  async function fetchUploadedSongRows() {
    if (!supabase || !profile.id) return [];
    const result = await supabase.from("music_uploaded_songs")
      .select("id, storage_path, artwork_path, title, artist, album, mime_type, file_size, created_at")
      .order("created_at", { ascending: false });
    if (result.error) {
      if (result.error.code !== "42P01") console.warn("Uploaded music library is unavailable:", result.error.message);
      return [];
    }
    return result.data || [];
  }

  function applyAlbumGroupRows(targetTracks, rows) {
    const map = new Map((rows || []).map(row => [String(row.song_path), row]));
    targetTracks.forEach(track => {
      const group = map.get(String(track.path));
      if (!group) return;
      const movie = String(group.movie_title || group.album_title || "").trim();
      if (!movie) return;
      track.movieTitle = movie;
      track.albumGroupKey = "movie:" + movie.toLocaleLowerCase();
      track.album = movie;
      track.albumGroupPublished = group.published === true;
      if (group.artist) track.albumGroupArtist = group.artist;
      if (group.artwork_url) track.art = group.artwork_url;
    });
  }

  async function loadAlbumGroupMappings(targetTracks = tracks) {
    let cached = [];
    try {
      const parsed = JSON.parse(localStorage.getItem("msmi-album-groups-v1") || "[]");
      cached = Array.isArray(parsed) ? parsed : [];
    } catch {}
    if (cached.length) {
      albumGroupRows = isAdmin ? cached : cached.filter(row => row.published === true);
      applyAlbumGroupRows(targetTracks, albumGroupRows);
    }

    if (!supabase || !profile.id || !navigator.onLine) return albumGroupRows;
    try {
      let query = supabase.from("music_album_groups")
        .select("song_path,movie_title,album_title,artist,artwork_url,published,updated_at");
      if (!isAdmin) query = query.eq("published", true);
      const result = await query.order("updated_at", { ascending: false });
      if (result.error) throw result.error;
      albumGroupRows = result.data || [];
      try { localStorage.setItem("msmi-album-groups-v1", JSON.stringify(albumGroupRows)); } catch {}
      applyAlbumGroupRows(targetTracks, albumGroupRows);
    } catch (error) {
      if (error?.code !== "42P01" && !albumGroupSchemaWarningShown) {
        console.warn("Album groups unavailable. Run supabase_music_album_groups.sql.", error);
        albumGroupSchemaWarningShown = true;
      }
    }
    return albumGroupRows;
  }

  function getRecentlyAddedTracks(limit = 24) {
    return tracks.filter(track => Number(track.addedAt) > 0)
      .sort((a, b) => Number(b.addedAt) - Number(a.addedAt)).slice(0, limit);
  }

  function rememberRecentlyAdded(trackList) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("msmi-recent-added") || "{}"); } catch {}
    const now = Date.now();
    trackList.forEach(track => { if (track?.path) { track.addedAt = now; saved[track.path] = now; } });
    const entries = Object.entries(saved).sort((a,b) => b[1]-a[1]).slice(0,100);
    try { localStorage.setItem("msmi-recent-added", JSON.stringify(Object.fromEntries(entries))); } catch {}
  }

  function filenameTitle(filename) {
    return filename
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* ========================================================
     SAFE LOCAL METADATA CACHE
     Cache failures must never stop the library from loading.
  ======================================================== */

  const METADATA_DB_NAME = "MSMIMusicMetadata";
  const METADATA_DB_VERSION = 1;
  const METADATA_STORE_NAME = "tracks";

  function metadataCacheKey(track) {
    return `${owner}/${repo}/${branch}/${track.path}:${track.sha || ""}`;
  }

  function openMetadataDB() {
    if (metadataDBPromise) return metadataDBPromise;
    if (!window.indexedDB) return Promise.resolve(null);

    metadataDBPromise = new Promise(resolve => {
      let request;

      try {
        request = window.indexedDB.open(
          METADATA_DB_NAME,
          METADATA_DB_VERSION
        );
      } catch (error) {
        console.warn("Metadata cache is unavailable:", error);
        resolve(null);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(METADATA_STORE_NAME)) {
          db.createObjectStore(METADATA_STORE_NAME, { keyPath: "key" });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          metadataDBPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        console.warn("Could not open metadata cache:", request.error);
        resolve(null);
      };

      request.onblocked = () => {
        console.warn("Metadata cache opening is blocked by another tab.");
        resolve(null);
      };
    });

    return metadataDBPromise;
  }

  async function getCachedMetadata(track) {
    try {
      const db = await openMetadataDB();
      if (!db) return null;

      return await new Promise(resolve => {
        let transaction;

        try {
          transaction = db.transaction(METADATA_STORE_NAME, "readonly");
          const request = transaction
            .objectStore(METADATA_STORE_NAME)
            .get(metadataCacheKey(track));

          request.onsuccess = () => {
            resolve(request.result?.metadata || null);
          };
          request.onerror = () => resolve(null);
          transaction.onabort = () => resolve(null);
          transaction.onerror = () => resolve(null);
        } catch (error) {
          console.warn("Metadata cache read failed:", error);
          resolve(null);
        }
      });
    } catch (error) {
      console.warn("Metadata cache read skipped:", error);
      return null;
    }
  }

  async function getCachedMetadataBatch(trackList) {
    const result = new Map();
    try {
      const db = await openMetadataDB();
      if (!db) return result;
      await new Promise(resolve => {
        try {
          const transaction = db.transaction(METADATA_STORE_NAME, "readonly");
          const request = transaction.objectStore(METADATA_STORE_NAME).getAll();
          request.onsuccess = () => {
            (request.result || []).forEach(record => {
              if (record?.key) result.set(record.key, record.metadata || null);
            });
            resolve();
          };
          request.onerror = resolve;
          transaction.onabort = resolve;
          transaction.onerror = resolve;
        } catch (error) {
          console.warn("Bulk metadata cache read failed:", error);
          resolve();
        }
      });
    } catch (error) {
      console.warn("Bulk metadata cache unavailable:", error);
    }
    return result;
  }

  async function saveCachedMetadata(track) {
    try {
      const db = await openMetadataDB();
      if (!db || !track?.metadataLoaded) return false;

      const metadata = {
        name: track.name || "",
        artist: track.artist || "Unknown Artist",
        album: track.album || "Unknown Album",
        year: track.year || "",
        trackNumber: track.trackNumber || "",
        genre: track.genre || "",
        art: track.art || ""
      };

      return await new Promise(resolve => {
        let transaction;

        try {
          transaction = db.transaction(METADATA_STORE_NAME, "readwrite");
          transaction.objectStore(METADATA_STORE_NAME).put({
            key: metadataCacheKey(track),
            metadata,
            updatedAt: Date.now()
          });

          transaction.oncomplete = () => resolve(true);
          transaction.onerror = () => resolve(false);
          transaction.onabort = () => resolve(false);
        } catch (error) {
          console.warn("Metadata cache write failed:", error);
          resolve(false);
        }
      });
    } catch (error) {
      console.warn("Metadata cache write skipped:", error);
      return false;
    }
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

  async function readMetadata(track, cachedRecord = undefined) {
    try {
      const cached = cachedRecord === undefined ? await getCachedMetadata(track) : cachedRecord;
      const cacheHasAlbumData = cached &&
        cached.album && cached.album !== "Unknown Album";

      if (cacheHasAlbumData) {
        Object.assign(track, {
          name: cached.name || track.name,
          artist: cached.artist || "Unknown Artist",
          album: cached.album || "Unknown Album",
          year: cached.year || "",
          trackNumber: cached.trackNumber || "",
          genre: cached.genre || "",
          art: cached.art || "",
          metadataLoaded: true,
          metadataCached: true
        });
        return track;
      }

      // Read a compact prefix first. Retry with a larger prefix only when
      // the album tag was not recovered from the first 512 KB.
      const readTagRange = async maxBytes => {
        const partialResponse = await fetch(track.url, {
          headers: { Range: `bytes=0-${maxBytes - 1}` },
          cache: "force-cache"
        });
        if (partialResponse.status !== 206) {
          try { await partialResponse.body?.cancel(); } catch {}
          throw new Error("The music host did not return a safe partial metadata response.");
        }
        const contentRange = partialResponse.headers.get("content-range");
        if (contentRange && !contentRange.startsWith("bytes 0-")) {
          try { await partialResponse.body?.cancel(); } catch {}
          throw new Error("Unexpected metadata byte range.");
        }
        const partialBlob = await partialResponse.blob();
        if (!partialBlob.size || partialBlob.size > maxBytes) {
          throw new Error("Metadata response exceeded its byte limit.");
        }
        const partialFile = new File([partialBlob], track.filename, {
          type: partialBlob.type || "audio/mpeg"
        });
        await parseTagFile(partialFile, track);
      };

      await readTagRange(512 * 1024);
      if (!track.album || track.album === "Unknown Album") {
        await readTagRange(1024 * 1024);
      }

      // Cache only useful tags. Do not cache a failed/empty tag read as this
      // would prevent the album metadata from being retried later.
      const hasUsefulMetadata =
        !!track.album && track.album !== "Unknown Album";

      if (track.metadataLoaded && hasUsefulMetadata) {
        await saveCachedMetadata(track);
      }
    } catch (error) {
      console.warn("Metadata issue:", track.filename, error);
      track.metadataError = error.message || "Metadata unavailable";
    }

    return track;
  }

  function loadTrackMetadataJob(track, cachedRecord = undefined) {
    if (!track?.path) return Promise.resolve(track);
    if (track.metadataLoaded && track.artist && track.album) return Promise.resolve(track);
    let pending = metadataJobs.get(track.path);
    if (!pending) {
      pending = readMetadata(track, cachedRecord).finally(() => {
        if (metadataJobs.get(track.path) === pending) metadataJobs.delete(track.path);
      });
      metadataJobs.set(track.path, pending);
    }
    return pending;
  }

  /* ========================================================
     LIBRARY SCAN
  ======================================================== */

  async function scanLibrary(forceRemote = false) {
    if (scanning) return;
    scanning = true;
    skipMetadataScan = false;
    setText("#connection-status", "OPENING MUSIC COLLECTION");

    try {
      makeURLs();

      const prefix = String(folder || "").split("/").filter(Boolean).join("/") + "/";
      const extensions = new Set(["mp3", "wav", "flac", "m4a", "aac", "ogg", "oga", "opus"]);
      const isAudioFile = file => file && file.path && file.path.startsWith(prefix) &&
        extensions.has(String(file.path).split(".").pop().toLowerCase());
      const useBundledCatalog = owner === "shekmohammedirfan" &&
        repo === "MSMIMUSIC" && branch === "main" && prefix === "MSMI_SONG/";
      const catalogCacheKey = "msmi-catalog-v1:" + owner + "/" + repo + "/" + branch + "/" + folder;
      const previousCatalogPaths = new Set();

      try {
        const oldCatalog = JSON.parse(localStorage.getItem(catalogCacheKey) || "null");
        (oldCatalog?.songs || []).forEach(item => {
          if (item?.path) previousCatalogPaths.add(item.path);
        });
      } catch {}

      let files = [];

      // Paint immediately from the local catalog. Never wait for GitHub's
      // folder/tree API before the first playable songs appear.
      if (useBundledCatalog) {
        const catalogByPath = new Map();
        const mergeCatalog = items => {
          (items || []).forEach(item => {
            if (isAudioFile(item)) catalogByPath.set(item.path, {
              path: item.path,
              size: Number(item.size || 0),
              sha: item.sha || ""
            });
          });
        };

        try {
          const cachedCatalog = JSON.parse(localStorage.getItem(catalogCacheKey) || "null");
          mergeCatalog(cachedCatalog?.songs);
        } catch (error) {
          console.warn("Cached music catalog could not be read:", error);
        }

        const inlineCatalog = document.getElementById("msmi-inline-catalog");
        if (inlineCatalog?.textContent) {
          try {
            const manifestData = JSON.parse(inlineCatalog.textContent);
            mergeCatalog(manifestData.songs);
          } catch (error) {
            console.warn("Inline music catalog could not be read:", error);
          }
        }
        files = [...catalogByPath.values()];
      }

      // Non-bundled repositories can use the generated manifest as the
      // first source too. This is smaller/faster than the recursive tree API.
      if (!files.length) {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 4500);
          let response;
          try {
            response = await fetch("music-library.json", {
              cache: "force-cache",
              signal: controller.signal
            });
          } finally {
            clearTimeout(timeout);
          }
          if (response.ok) {
            const manifestData = await response.json();
            files = (manifestData.songs || []).filter(isAudioFile);
          }
        } catch (error) {
          console.info("Music manifest unavailable; trying the public GitHub folder.", error);
        }
      }

      // First-run fallback only. In normal operation the inline/local manifest
      // is enough to render the full library without a network round trip.
      if (!files.length && navigator.onLine) {
        try {
          files = (await fetchGitHubMusicFolderFiles()).filter(isAudioFile);
        } catch (folderError) {
          console.warn("GitHub folder listing unavailable:", folderError);
        }
      }

      if (!files.length) {
        if (!navigator.onLine) {
          await restoreOfflineLibrary();
          return;
        }
        throw new Error("The music catalog is empty or unavailable. Check music-library.json and the GitHub MSMI_SONG folder.");
      }

      // Remove duplicate paths while preserving the published catalog order.
      const seenPaths = new Set();
      files = files.filter(file => {
        if (!isAudioFile(file) || seenPaths.has(file.path)) return false;
        seenPaths.add(file.path);
        return true;
      });

      try {
        localStorage.setItem(catalogCacheKey, JSON.stringify({
          songs: files.map(file => ({
            path: file.path,
            size: Number(file.size || 0),
            sha: file.sha || ""
          }))
        }));
      } catch (error) {
        console.warn("Could not cache the music catalog:", error);
      }

      let recentAddedMap = {};
      try {
        recentAddedMap = JSON.parse(localStorage.getItem("msmi-recent-added") || "{}");
      } catch {}

      tracks = files.map((file, index) => {
        const filename = String(file.path).split("/").pop();
        return {
          addedAt: Number(recentAddedMap[file.path] || 0),
          id: index,
          filename,
          size: Number(file.size || 0),
          sha: file.sha || "",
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

      const newPaths = tracks.filter(track => !previousCatalogPaths.has(track.path));
      if (previousCatalogPaths.size && newPaths.length) rememberRecentlyAdded(newPaths);

      // Render the album-first Discover view before loading tags/artwork or
      // requesting any remote directory listing.
      const albumGroupsReady = loadAlbumGroupMappings(tracks);
      restorePlaybackState();
      updateCounts();
      renderCurrentView();
      hideLoading();
      setText("#connection-status", "MUSIC READY · " + tracks.length + " SONGS");

      // Upgrade visible album titles/artwork in the background. The user can
      // play immediately while ID3 tags are read and cached progressively.
      (async () => {
        const cachedMetadata = await getCachedMetadataBatch(tracks);
        const uncached = [];
        tracks.forEach(track => {
          const cached = cachedMetadata.get(metadataCacheKey(track));
          if (cached && cached.album && cached.album !== "Unknown Album") {
            Object.assign(track, cached, { metadataLoaded: true, metadataCached: true });
          } else {
            uncached.push(track);
          }
        });

        if (currentView === "all") renderCurrentView();
        await albumGroupsReady;

        const githubUncached = uncached.filter(track => !track.storagePath);
        metadataReadCount = 0;
        metadataReadTotal = githubUncached.length;
        const available = githubUncached.length ? await loadTagReader() : false;

        if (available && !skipMetadataScan) {
          const batchSize = 10;
          for (let index = 0; index < githubUncached.length; index += batchSize) {
            if (skipMetadataScan) break;
            const batch = githubUncached.slice(index, index + batchSize);
            await Promise.all(batch.map(async track => {
              await loadTrackMetadataJob(track, null);
              metadataReadCount++;
            }));
            // Avoid repainting the full album grid after each metadata batch.
            setText("#connection-status", "ALBUM ART & DETAILS · " +
              metadataReadCount + "/" + metadataReadTotal);
          }
        }

        metadataReadTotal = 0;
        updateCounts();
        if (currentView !== "admin") renderCurrentView();
        setText("#connection-status", "MUSIC READY · " + tracks.length + " SONGS");
        console.log("MSMI MUSIC library ready:", {
          songs: tracks.length,
          albums: getAlbums().length,
          backgroundMetadata: githubUncached.length
        });
      })().catch(error => {
        console.warn("Background music details could not be completed:", error);
        setText("#connection-status", "MUSIC READY · " + tracks.length + " SONGS");
      });

      // Keep the argument for older callers, but remote synchronization is
      // now handled separately so it never blocks Discover's first render.
      if (forceRemote) refreshLibraryInBackground(true);
    } catch (error) {
      console.error("Library scan failed:", error);
      if (!navigator.onLine) {
        try {
          await restoreOfflineLibrary();
        } catch (offlineError) {
          console.error("Offline library restore failed:", offlineError);
          toast("Could not open offline music storage.");
        }
      } else {
        setText("#connection-status", "LIBRARY ERROR");
        const container = $("#track-list");
        if (container) {
          container.innerHTML = '<div class="empty-state"><h3>Music could not be opened</h3><p>' +
            escapeHTML(error.message || "Please try again.") +
            '</p><button type="button" class="primary-button" id="empty-refresh">RETRY</button></div>';
        }
      }
    } finally {
      scanning = false;
      hideLoading();
    }
  }

  async function refreshLibraryInBackground(force) {
    if (backgroundRefreshBusy || scanning || !navigator.onLine) return;
    if (!force && Date.now() - lastBackgroundRefreshAt < 120000) return;
    backgroundRefreshBusy = true;
    lastBackgroundRefreshAt = Date.now();
    try {
      const known = new Set(tracks.map(track => track.path));
      const additions = [];
      try {
        const remoteFiles = await fetchGitHubMusicFolderFiles();
        remoteFiles.forEach(file => {
          if (!file.path || known.has(file.path)) return;
          const filename = file.path.split("/").pop();
          additions.push({
            id: tracks.length + additions.length, filename,
            size: Number(file.size || 0), sha: file.sha || "", path: file.path,
            url: fileURL(file.path), name: filenameTitle(filename),
            artist: "Unknown Artist", album: "Unknown Album", year: "",
            trackNumber: "", genre: "", format: filename.split(".").pop().toUpperCase(),
            art: "", metadataLoaded: false, source: "github"
          });
          known.add(file.path);
        });
      } catch (error) {
        console.warn("Background GitHub music refresh failed:", error);
      }

      const uploadedRows = await fetchUploadedSongRows();
      uploadedRows.forEach(row => {
        const path = "uploaded:" + row.id;
        if (known.has(path)) return;
        additions.push(uploadedSongToTrack(row));
        known.add(path);
      });

      if (!additions.length) {
        await loadAlbumGroupMappings(tracks);
        if (currentView !== "admin") renderCurrentView();
        setText("#connection-status", "LIBRARY UP TO DATE · " + tracks.length + " SONGS");
        return;
      }
      rememberRecentlyAdded(additions);
      tracks.push(...additions);
      await loadAlbumGroupMappings(tracks);
      updateCounts();
      if (currentView !== "admin") renderCurrentView();
      setText("#connection-status", "NEW MUSIC ADDED · " + additions.length + " TRACK" + (additions.length === 1 ? "" : "S"));

      const newGithubTracks = additions.filter(track => !track.storagePath);
      if (newGithubTracks.length) {
        const available = await loadTagReader();
        if (available) {
          for (let i = 0; i < newGithubTracks.length; i += 8) {
            await Promise.all(newGithubTracks.slice(i, i + 8).map(track => loadTrackMetadataJob(track, null)));
          }
        }
      }
      updateCounts();
      if (currentView !== "admin") renderCurrentView();
      setText("#connection-status", "MUSIC LIBRARY UPDATED · " + tracks.length + " SONGS");
    } finally {
      backgroundRefreshBusy = false;
    }
  }

  function startBackgroundLibraryRefresh() {
    window.setInterval(() => {
      if (!document.hidden) refreshLibraryInBackground(false);
    }, 180000);
    window.addEventListener("focus", () => refreshLibraryInBackground(false));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshLibraryInBackground(false);
    });
  }

  /* ========================================================
     ALBUMS AND ARTISTS
  ======================================================== */

  function getAlbums() {
    const map = new Map();
    tracks.forEach(track => {
      const tagAlbum = String(track.album || "").trim();
      const name = String(track.movieTitle || (
        tagAlbum && tagAlbum !== "Unknown Album"
          ? tagAlbum
          : filenameTitle(track.filename || track.name || "Unassigned song")
      )).trim();
      const artistName = track.artist || "Unknown Artist";
      // Admin-published movie groups intentionally combine songs by different
      // singers. Ordinary ID3 albums remain separated by album + artist.
      const key = track.albumGroupKey ||
        (name.toLocaleLowerCase() + "::" + artistName.trim().toLocaleLowerCase());
      if (!map.has(key)) {
        map.set(key, {
          key, name, artist: track.albumGroupKey ? "Various Artists" : artistName,
          year: track.year, art: track.art, tracks: [],
          latestAddedAt: 0, isAdminGrouped: !!track.albumGroupKey
        });
      }
      const album = map.get(key);
      album.tracks.push(track);
      album.latestAddedAt = Math.max(album.latestAddedAt, Number(track.addedAt || 0));
      if (!album.art && track.art) album.art = track.art;
      if (!album.year && track.year) album.year = track.year;
      if (!album.isAdminGrouped && album.artist === "Unknown Artist" && artistName !== "Unknown Artist") {
        album.artist = artistName;
      }
    });
    return [...map.values()].map(album => {
      album.tracks.sort((a, b) => {
        const left = Number.parseInt(String(a.trackNumber || "").split("/")[0], 10);
        const right = Number.parseInt(String(b.trackNumber || "").split("/")[0], 10);
        if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return left - right;
        return a.name.localeCompare(b.name);
      });
      return album;
    }).sort((a, b) => b.latestAddedAt - a.latestAddedAt || a.name.localeCompare(b.name) || a.artist.localeCompare(b.artist));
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
        alt="${escapeHTML(track.album)}" loading="lazy" decoding="async" fetchpriority="low">`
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
        ["all-music", "♫", "All Music"],
        ["albums", "▣", "Albums"],
        ["artists", "♬", "Artists"],
        ["playlists", "▤", "My Playlists"],
        ["community", "◎", "Shared Playlists"],
        ["request", "✉", "Request Song"],
        ["feedback", "✧", "Feedback"]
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
            <span class="nav-symbol">★</span>Admin Studio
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

    if (!$("#expanded-player")) {
      document.body.insertAdjacentHTML("beforeend", `
        <section class="expanded-player hidden" id="expanded-player" aria-label="Expanded music player">
          <button class="expanded-close" id="expanded-close" aria-label="Close player">×</button>
          <div class="expanded-topline"><span>MSMI MUSIC</span><span>NOW PLAYING</span></div>
          <div class="expanded-layout">
            <div class="expanded-main">
              <div class="expanded-art-wrap" id="expanded-art-wrap"><div class="expanded-art" id="expanded-art">♫</div></div>
              <div class="expanded-track-info">
                <span class="eyebrow">LISTENING NOW</span>
                <h1 id="expanded-title">Choose a song</h1>
                <p id="expanded-artist">Your music starts here</p>
                <small id="expanded-album">Album information</small>
                <button type="button" class="expanded-source-button" id="expanded-open-source">OPEN ALBUM / PLAYLIST ↗</button>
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
              <div class="audio-enhancer">
                <label for="audio-preset">AUDIO ENHANCER</label>
                <select id="audio-preset" aria-label="Audio quality profile">
                  <option value="original">Original audio</option>
                  <option value="balanced">Balanced</option>
                  <option value="bass">Bass boost</option>
                  <option value="vocal">Vocal clarity</option>
                  <option value="bright">Bright detail</option>
                  <option value="studio">Studio detail</option>
                </select>
                <small id="audio-quality-status">Balanced EQ · source file is unchanged</small>
              </div>
              <section class="expanded-playlist-panel" aria-label="Current playlist">
                <div class="expanded-playlist-heading">
                  <div><span class="eyebrow">FROM THIS COLLECTION</span><h2 id="expanded-playlist-title">Playlist songs</h2><small id="expanded-playlist-count">0 songs</small></div>
                  <button type="button" id="expanded-playlist-playall" class="expanded-playall-button">▶ PLAY ALL</button>
                </div>
                <div id="expanded-playlist-list" class="expanded-playlist-list"></div>
              </section>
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


  function syncAndroidMediaSession(track = tracks[currentIndex]) {
    if (!track) return;
    const artwork = track.art || "";
    const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.name || "MSMI MUSIC",
          artist: track.artist || "Unknown Artist",
          album: track.album || "MSMI MUSIC",
          artwork: artwork ? [{ src: artwork, sizes: "512x512", type: "image/jpeg" }] : []
        });
        navigator.mediaSession.playbackState = audio.paused ? "paused" : "playing";
        if (navigator.mediaSession.setPositionState && duration > 0) {
          navigator.mediaSession.setPositionState({
            duration,
            playbackRate: audio.playbackRate || 1,
            position: Math.min(position, duration)
          });
        }
      }
    } catch (error) {
      console.debug("Browser media session metadata unavailable:", error);
    }
    // Native Android bridge creates the system notification and lock-screen controls.
    try {
      if (IS_ANDROID_APP && window.MSMIMedia) {
        window.MSMIMedia.updateMetadata(
          String(track.name || "MSMI MUSIC"),
          String(track.artist || "Unknown Artist"),
          String(track.album || "MSMI MUSIC"),
          String(artwork || "")
        );
        window.MSMIMedia.updatePlayback(!audio.paused, position, duration);
      }
    } catch (error) {
      console.debug("Android media notification bridge unavailable:", error);
    }
  }

  function installMediaSessionActions() {
    if (!("mediaSession" in navigator)) return;
    const actions = {
      play: () => { if (audio.paused) togglePlay(); },
      pause: () => { if (!audio.paused) audio.pause(); },
      previoustrack: () => previousTrack(),
      nexttrack: () => nextTrack(),
      seekbackward: details => { audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10)); },
      seekforward: details => { audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + (details.seekOffset || 10)); },
      seekto: details => { if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime; }
    };
    Object.entries(actions).forEach(([name, handler]) => {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch {}
    });
  }

  window.MSMI_ANDROID_MEDIA = {
    togglePlay: () => togglePlay(),
    nextTrack: () => nextTrack(),
    previousTrack: () => previousTrack(),
    seekTo: seconds => { if (Number.isFinite(Number(seconds))) audio.currentTime = Number(seconds); }
  };

  function updateNowPlayingDetails() {
    const track = tracks[currentIndex];
    if (!track) return;

    setText("#detail-title", track.name);
    setText("#detail-artist", track.artist);
    setText("#now-title", track.name);
    setText("#now-artist", [track.artist, track.album].filter(Boolean).join(" · "));
    setText("#stage-song-title", track.name || "Now playing");
    setText("#stage-song-meta", [track.artist, track.album].filter(Boolean).join(" · ") || "MSMI MUSIC");
    const stageCover = $("#stage-vinyl-cover");
    if (stageCover) stageCover.innerHTML = track.art
      ? '<img src="' + escapeHTML(track.art) + '" alt="">'
      : '<span>MSMI</span>';
    syncDiscoverPlaybackState();
    setText("#expanded-title", track.name);
    setText("#expanded-artist", track.artist || "Unknown Artist");
    setText("#expanded-album", track.album || "Unknown Album");
    const sourceLabel = activeQueueSource && activeQueue?.includes(currentIndex)
      ? activeQueueSource.name : (track.album || "Album");
    const sourceButton = $("#expanded-open-source");
    if (sourceButton) sourceButton.textContent = `OPEN ${String(sourceLabel).toUpperCase()} ↗`;
    setText("#detail-album", `ALBUM: ${track.album}`);
    setText("#detail-year", track.year ? `YEAR: ${track.year}` : "YEAR: —");
    setText("#detail-format", track.format);
    setText("#detail-track",
      track.trackNumber ? `TRACK: ${track.trackNumber}` : "TRACK: —");
    setText("#detail-genre",
      track.genre ? `GENRE: ${track.genre}` : "FEEL THE SOUND");

    const visibleAlbumDiscs = document.querySelectorAll(".album-vinyl[data-album-name]");
    if (visibleAlbumDiscs.length) {
      const albumGroups = getAlbums();
      visibleAlbumDiscs.forEach(disc => {
        const album = albumGroups.find(item => item.name === disc.dataset.albumName);
        const playing = !audio.paused && !!album?.tracks.some(item => item.path === track.path);
        disc.classList.toggle("is-spinning", playing);
      });
    }

    const coverBox = $("#now-disc-cover");
    $("#now-disc")?.classList.toggle("disc-playing", !audio.paused);
    // Keep the full-screen album artwork stationary while audio plays.

    if (coverBox) {
      coverBox.innerHTML = track.art
        ? `<img src="${track.art}" alt="Album artwork">`
        : "♫";
    }
    syncAndroidMediaSession(track);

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

  function formatDownloadSpeed(bytesPerSecond) {
    const speed = Math.max(0, Number(bytesPerSecond) || 0);
    if (speed >= 1024 * 1024) return `${(speed / (1024 * 1024)).toFixed(1)} MB/s`;
    if (speed >= 1024) return `${(speed / 1024).toFixed(0)} KB/s`;
    return speed > 0 ? `${Math.round(speed)} B/s` : "Starting";
  }

  function updateAlbumDownloadBadge(track) {
    if (currentView !== "albums" || !track?.path) return;
    const albums = getAlbums();
    const albumIndex = albums.findIndex(album =>
      album.tracks.some(item => item.path === track.path)
    );
    if (albumIndex < 0) return;

    const album = albums[albumIndex];
    const card = document.querySelector(`[data-album-index="${albumIndex}"]`);
    const badge = card?.querySelector(".album-offline-status");
    if (!badge) return;

    const saved = album.tracks.filter(item => offlineDownloadedPaths.has(item.path)).length;
    const active = album.tracks.filter(item => downloadingTracks.has(item.path)).length;
    const speed = album.tracks.reduce((sum, item) =>
      sum + (downloadProgress.get(item.path)?.speedBps || 0), 0);

    badge.textContent = active
      ? `DOWNLOADING ${saved + active}/${album.tracks.length} · ${speed > 0 ? formatDownloadSpeed(speed) : "STARTING"}`
      : saved === album.tracks.length
        ? `✓ OFFLINE READY · ${saved}/${album.tracks.length}`
        : `OFFLINE ${saved}/${album.tracks.length}`;
    badge.classList.toggle("is-downloading", active > 0);
    badge.classList.toggle("is-offline", saved === album.tracks.length && offlineStatusReady);
  }

  function offlineStatusMarkup(track) {
    const path = track?.path || "";
    if (downloadingTracks.has(path)) {
      const progress = downloadProgress.get(path);
      const percent = progress?.total > 0
        ? `${Math.min(100, Math.floor((progress.loaded / progress.total) * 100))}%`
        : "";
      const speed = progress?.speedBps > 0
        ? formatDownloadSpeed(progress.speedBps)
        : "Starting";
      return `<span class="offline-track-status is-downloading" title="Actual download speed for this song">${speed} · ${percent || "…"} </span>`;
    }
    if (offlineDownloadedPaths.has(path)) return '<span class="offline-track-status is-offline" title="Saved on this device">✓ OFFLINE</span>';
    if (!offlineStatusReady) return '<span class="offline-track-status is-checking" title="Checking device storage">CHECKING</span>';
    return '<span class="offline-track-status is-online" title="Not downloaded; plays through internet streaming">NOT SAVED</span>';
  }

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
          <span class="track-number">${multiSelectMode ? `<input class="track-select-box" type="checkbox" data-select-track="${index}" ${selectedTracks.has(index) ? "checked" : ""} aria-label="Select ${escapeHTML(track.name)}">` : String(index + 1).padStart(2, "0")}</span>

          <div class="track-title-cell">
            ${cover(track)}
            <div class="track-name">
              <strong>${escapeHTML(track.name)}</strong>
              <small>${escapeHTML(track.artist || "Unknown Artist")}</small>
              <small class="track-movie-name">MOVIE · ${escapeHTML(track.movieTitle || track.album || "Unassigned")}</small>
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
          <div class="track-offline-actions">
            ${offlineStatusMarkup(track)}
            ${offlineDownloadedPaths.has(track.path)
              ? '<span class="track-save-button is-saved" title="Saved on this device">✓ SAVED</span>'
              : downloadingTracks.has(track.path)
                ? '<span class="track-save-button is-saving">SAVING</span>'
                : `<button type="button" class="track-save-button" data-save-track="${index}">⇩ SAVE</button>`}
          </div>
        </div>
      `;
    }).join("");

    setText("#track-count", String(list.length));
  }


  /* OFFLINE MUSIC STORAGE (IndexedDB keeps full audio blobs on this device) */
  function openOfflineDB() {
    if (offlineDBPromise) return offlineDBPromise;
    offlineDBPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(OFFLINE_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OFFLINE_STORE)) db.createObjectStore(OFFLINE_STORE, { keyPath: "path" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { offlineDBPromise = null; throw error; });
    return offlineDBPromise;
  }

  async function getOfflineRecord(path) {
    const db = await openOfflineDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(OFFLINE_STORE, "readonly").objectStore(OFFLINE_STORE).get(path);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveOfflineTrack(track, blob) {
    const db = await openOfflineDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(OFFLINE_STORE, "readwrite").objectStore(OFFLINE_STORE).put({
        path: track.path, name: track.name, artist: track.artist, album: track.album,
        format: track.format, year: track.year || "", genre: track.genre || "",
        trackNumber: track.trackNumber || "", art: track.art || "",
        blob, savedAt: Date.now()
      });
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  async function listOfflineRecords() {
    const db = await openOfflineDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(OFFLINE_STORE, "readonly").objectStore(OFFLINE_STORE).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function listOfflinePaths() {
    const db = await openOfflineDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(OFFLINE_STORE, "readonly").objectStore(OFFLINE_STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function refreshOfflineStatus() {
    if (offlineStatusPromise) return offlineStatusPromise;
    offlineStatusPromise = (async () => {
      try {
        const paths = await listOfflinePaths();
        offlineDownloadedPaths.clear();
        paths.forEach(path => offlineDownloadedPaths.add(String(path)));
      } catch (error) {
        console.warn("Offline status could not be read:", error);
      } finally {
        offlineStatusReady = true;
      }
      return offlineDownloadedPaths;
    })();
    return offlineStatusPromise;
  }

  async function restoreOfflineLibrary() {
    const records = await listOfflineRecords();
    offlineDownloadedPaths.clear();
    records.forEach(record => offlineDownloadedPaths.add(record.path));
    offlineStatusReady = true;
    tracks = records.map((record, index) => {
      const url = URL.createObjectURL(record.blob);
      offlineObjectURLs.set(record.path, url);
      return {
        id: index, filename: record.path.split("/").pop(), path: record.path,
        url, name: record.name || filenameTitle(record.path.split("/").pop()),
        artist: record.artist || "Unknown Artist", album: record.album || "Unknown Album",
        format: record.format || record.path.split(".").pop().toUpperCase(),
        size: record.blob?.size || 0, art: record.art || "", year: record.year || "",
        trackNumber: record.trackNumber || "", genre: record.genre || "",
        metadataLoaded: true, metadataCached: true
      };
    });
    updateCounts();
    renderCurrentView();
    setText("#connection-status", "OFFLINE MODE");
    toast(records.length ? `Offline library ready · ${records.length} downloaded songs` : "No downloaded songs are available offline.");
    return records.length;
  }

  async function getOfflineURL(track) {
    if (offlineObjectURLs.has(track.path)) return offlineObjectURLs.get(track.path);
    const record = await getOfflineRecord(track.path);
    if (!record?.blob) return null;
    const url = URL.createObjectURL(record.blob);
    offlineObjectURLs.set(track.path, url);
    return url;
  }

  async function isTrackOffline(track) {
    await refreshOfflineStatus();
    return offlineDownloadedPaths.has(track.path);
  }

  function requestOfflineBlob(url, track, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, true);
      xhr.responseType = "blob";
      xhr.timeout = 180000;
      xhr.onprogress = event => {
        onProgress?.(
          event.loaded,
          event.lengthComputable ? event.total : Number(track.size) || 0
        );
      };
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          const error = new Error(`Music server returned HTTP ${xhr.status}`);
          error.httpStatus = xhr.status;
          error.retryable = xhr.status === 408 || xhr.status === 429 || xhr.status >= 500;
          reject(error);
          return;
        }
        const blob = xhr.response instanceof Blob
          ? xhr.response
          : new Blob([xhr.response], { type: "audio/mpeg" });
        if (!blob.size) {
          reject(new Error("The music server returned an empty audio file."));
          return;
        }
        resolve(blob);
      };
      xhr.onerror = () => reject(new Error("Network connection interrupted."));
      xhr.ontimeout = () => reject(new Error("Download timed out."));
      xhr.onabort = () => reject(new Error("Download was interrupted."));
      xhr.send();
    });
  }

  async function downloadOfflineBlob(track, onProgress) {
    // Use the CDN first for explicit offline downloads on both clients.
    // Normal web playback and metadata scanning keep their existing URLs.
    const urls = [...new Set([cdnFileURL(track), track.url, githubRawFileURL(track)].filter(Boolean))];
    let lastError = null;
    for (const url of urls) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await requestOfflineBlob(url, track, onProgress);
        } catch (error) {
          lastError = error;
          if (error.retryable === false) break;
          if (attempt === 0) {
            await new Promise(resolve => setTimeout(resolve, 350));
          }
        }
      }
    }
    throw lastError || new Error("The song could not be downloaded.");
  }

  async function downloadTracksOffline(list, label = "songs") {
    if (downloadBusy) return;
    if (!list.length) { toast("There are no songs to download."); return; }
    await refreshOfflineStatus();
    downloadBusy = true;

    let completed = 0;
    let skipped = list.filter(track => offlineDownloadedPaths.has(track.path)).length;
    let failed = 0;
    let completedBytes = 0;
    let cursor = 0;
    let lastRenderAt = 0;
    let lastProgressAt = 0;

    const pending = list.filter(track => !offlineDownloadedPaths.has(track.path));
    const concurrency = Math.min(5, pending.length);
    const sizesKnown = pending.length > 0 && pending.every(track => Number(track.size) > 0);
    const totalBytes = sizesKnown
      ? pending.reduce((sum, track) => sum + Number(track.size), 0)
      : 0;

    if (!pending.length) {
      toast("All selected songs are already saved on this device.");
      downloadBusy = false;
      return;
    }

    setText("#connection-status", `STARTING ${label.toUpperCase()} DOWNLOADS`);
    renderCurrentView();

    const refreshProgress = () => {
      if (Date.now() - lastProgressAt < 250) return;
      lastProgressAt = Date.now();

      let activeBytes = 0;
      let aggregateSpeed = 0;
      downloadProgress.forEach(progress => {
        activeBytes += Math.max(0, Number(progress.loaded) || 0);
        aggregateSpeed += Math.max(0, Number(progress.speedBps) || 0);
      });

      const percent = totalBytes > 0
        ? Math.min(100, Math.floor(((completedBytes + activeBytes) / totalBytes) * 100))
        : null;
      const percentText = percent === null ? "" : ` · ${percent}%`;
      const speedText = aggregateSpeed > 0
        ? ` · TOTAL ${formatDownloadSpeed(aggregateSpeed)}`
        : "";
      const remainingBytes = totalBytes > 0
        ? Math.max(0, totalBytes - completedBytes - activeBytes)
        : 0;
      const etaSeconds = aggregateSpeed > 0 && remainingBytes > 0
        ? Math.ceil(remainingBytes / aggregateSpeed)
        : 0;
      const etaText = etaSeconds > 0 ? ` · ETA ${formatTime(etaSeconds)}` : "";
      setText(
        "#connection-status",
        `DOWNLOADING ${completed + skipped}/${list.length}${percentText}${speedText}${etaText} · ${downloadProgress.size}/${concurrency} ACTIVE`
      );
    };

    const worker = async () => {
      while (true) {
        const position = cursor++;
        if (position >= pending.length) return;
        const track = pending[position];

        downloadingTracks.add(track.path);
        downloadProgress.set(track.path, {
          loaded: 0,
          total: Number(track.size) || 0,
          speedBps: 0,
          lastLoaded: 0,
          lastAt: 0,
          lastBadgeUpdate: 0,
          lastAlbumBadgeUpdate: 0
        });

        try {
          const blob = await downloadOfflineBlob(track, (loaded, total) => {
            const progress = downloadProgress.get(track.path);
            if (!progress) return;
            const now = performance.now();
            if (progress.lastAt > 0 && now > progress.lastAt && loaded >= progress.lastLoaded) {
              const deltaBytes = loaded - progress.lastLoaded;
              const elapsedSeconds = (now - progress.lastAt) / 1000;
              if (elapsedSeconds > 0 && deltaBytes > 0) {
                const instantSpeed = deltaBytes / elapsedSeconds;
                progress.speedBps = progress.speedBps > 0
                  ? progress.speedBps * 0.65 + instantSpeed * 0.35
                  : instantSpeed;
              }
            }
            progress.loaded = loaded;
            progress.total = total || progress.total;
            progress.lastLoaded = loaded;
            progress.lastAt = now;
            refreshProgress();

            const wallNow = Date.now();
            if (wallNow - progress.lastBadgeUpdate >= 350) {
              progress.lastBadgeUpdate = wallNow;
              const index = tracks.indexOf(track);
              const badge = index >= 0
                ? document.querySelector(`[data-row="${index}"] .offline-track-status`)
                : null;
              if (badge) {
                const percent = progress.total > 0
                  ? `${Math.min(100, Math.floor((loaded / progress.total) * 100))}%`
                  : "…";
                const speed = progress.speedBps > 0
                  ? formatDownloadSpeed(progress.speedBps)
                  : "Starting";
                badge.textContent = `${speed} · ${percent}`;
              }
            }
            if (currentView === "albums" && wallNow - progress.lastAlbumBadgeUpdate >= 700) {
              progress.lastAlbumBadgeUpdate = wallNow;
              updateAlbumDownloadBadge(track);
            }
          });

          await saveOfflineTrack(track, blob);
          if (!track.size) track.size = blob.size;
          offlineDownloadedPaths.add(track.path);
          completed++;
          completedBytes += Number(track.size) || blob.size;
        } catch (error) {
          failed++;
          console.warn("Offline download failed:", track.path, error);
        } finally {
          downloadingTracks.delete(track.path);
          downloadProgress.delete(track.path);
        }

        const now = Date.now();
        // Do not replace the entire view during a download: frequent DOM redraws
        // caused the Discover page and Download All control to visibly blink.
        if (now - lastRenderAt >= 1200) {
          if (currentView === "albums") updateAlbumDownloadBadge(track);
          lastRenderAt = now;
        }
        refreshProgress();
      }
    };

    try {
      await Promise.all(
        Array.from({ length: concurrency }, () => worker())
      );
      toast(`Offline save complete: ${completed} downloaded, ${skipped} already saved, ${failed} failed.`);
    } catch (error) {
      console.error("Offline download queue failed:", error);
      toast("Offline storage is unavailable. Check device storage and browser permissions.");
    } finally {
      downloadingTracks.clear();
      downloadProgress.clear();
      downloadBusy = false;
      setText("#connection-status", navigator.onLine ? "CONNECTED" : "OFFLINE MODE");
      renderCurrentView();
    }
  }

  async function showOfflineOptions() {
    await refreshOfflineStatus();
    const savedCount = tracks.filter(track => offlineDownloadedPaths.has(track.path)).length;
    showModal(`
      <div class="eyebrow">LISTEN WITHOUT INTERNET</div>
      <h2>Offline music</h2>
      <p>Save audio files on this device. Downloads use device storage and are available offline only in this browser/app on this device.</p>
      <div class="offline-modal-summary"><strong>${savedCount}</strong><span>of ${tracks.length} songs saved on this device</span></div>
      <button class="msmi-action" data-offline-all>⇩ Download all songs (${tracks.length})</button>
      <button class="msmi-action" data-offline-selected>☑ Download selected songs (${selectedTracks.size})</button>
      <button class="msmi-action" data-offline-my-playlists>♫ Download a playlist</button>
      <button class="msmi-action" data-offline-clear>Remove downloaded songs from this device</button>
      <small class="offline-note">Keep the app installed. Clearing app/browser data may remove offline songs.</small>
    `);
  }

  async function clearOfflineSongs() {
    if (!confirm("Remove all MSMI MUSIC offline downloads from this device?")) return;
    const db = await openOfflineDB();
    await new Promise((resolve, reject) => {
      const request = db.transaction(OFFLINE_STORE, "readwrite").objectStore(OFFLINE_STORE).clear();
      request.onsuccess = resolve; request.onerror = () => reject(request.error);
    });
    offlineObjectURLs.forEach(url => URL.revokeObjectURL(url));
    offlineObjectURLs.clear();
    offlineDownloadedPaths.clear();
    offlineStatusReady = true;
    closeModal();
    toast("Offline downloads removed from this device.");
    renderCurrentView();
  }

  function updateSelectionToolbar() {
    setText("#selected-song-count", String(selectedTracks.size));
    const button = $("#create-selected-playlist");
    if (button) button.disabled = selectedTracks.size === 0;
    ["#select-all-tracks", "#select-random-tracks", "#clear-selected-tracks", "#play-selected-tracks"]
      .forEach(selector => { const control = $(selector); if (control) control.disabled = !selectedTracks.size && selector !== "#select-random-tracks" && selector !== "#select-all-tracks"; });
    $("#multi-select-toggle")?.classList.toggle("active", multiSelectMode);
  }

  function selectAllTracks() {
    multiSelectMode = true; selectedTracks.clear();
    tracks.forEach((track, index) => selectedTracks.add(index));
    updateSelectionToolbar(); renderCurrentView();
  }

  function selectRandomTracks(count = 10) {
    multiSelectMode = true; selectedTracks.clear();
    const indexes = tracks.map((track, index) => index);
    for (let i = indexes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)); [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
    }
    indexes.slice(0, Math.min(count, indexes.length)).forEach(index => selectedTracks.add(index));
    updateSelectionToolbar(); renderCurrentView(); toast(`${selectedTracks.size} random songs selected.`);
  }

  function clearSelectedTracks() {
    selectedTracks.clear(); updateSelectionToolbar(); renderCurrentView();
  }

  function playSelectedTracks() {
    const indexes = [...selectedTracks].filter(index => tracks[index]).sort((a, b) => a - b);
    if (!indexes.length) { toast("Select songs first."); return; }
    setPlaybackQueue(indexes, { type: "selection", name: "Selected songs" });
    playTrack(indexes[0]);
  }

  async function createPlaylistFromSelected() {
    const chosen = [...selectedTracks].map(index => tracks[index]).filter(Boolean);
    if (!chosen.length) { toast("Select at least one song."); return; }
    const name = prompt("Enter a playlist name:");
    if (!name?.trim()) return;
    const playlistName = name.trim();
    if (!supabase || !profile.id) { toast("This playlist feature is not enabled in the public player."); return; }
    showLoading("Creating playlist...");
    try {
      const { data, error } = await supabase.from("music_playlists").insert({
        user_id: profile.id, username: profile.username, name: playlistName,
        is_public: true, is_admin_playlist: false
      }).select().single();
      if (error) throw error;
      let added = 0;
      for (const track of chosen) if (await addTrackToPlaylist(data.id, track, false)) added++;
      selectedTracks.clear();
      multiSelectMode = false;
      updateSelectionToolbar();
      await loadPlaylists();
      closeModal();
      toast(`Playlist created with ${added} songs.`);
      changeView("playlists");
    } catch (error) {
      console.error(error);
      toast("Could not create playlist: " + error.message);
    } finally { hideLoading(); }
  }

  async function chooseOfflinePlaylist() {
    await loadPlaylists();
    const mine = playlists.filter(p => p.user_id === profile.id);
    showModal(`
      <div class="eyebrow">OFFLINE PLAYLISTS</div><h2>Choose a playlist</h2>
      ${mine.length ? mine.map(p => `<button class="msmi-action" data-download-playlist="${escapeHTML(p.id)}">${escapeHTML(p.name)}</button>`).join("") : "<p>Create a playlist first.</p>"}
    `);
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
      <button class="msmi-action" data-play-next="${index}">⏭ Play next</button>
      <button class="msmi-action" data-add-queue="${index}">＋ Add to play queue</button>
      <button class="msmi-action" data-open-song-source="${index}">▣ Open corresponding album / playlist</button>
      <button class="msmi-action" data-add-song="${index}">＋ Add to a playlist</button>
      <button class="msmi-action" data-create-from-song="${index}">✚ Create playlist with this song</button>
      ${isAdmin ? `
        <button class="msmi-action" data-admin-create="${index}">★ Add to an official admin playlist</button>
      ` : `
        <button class="msmi-action" data-request-song="${index}">✉ Request this song / ask admin</button>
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
    // Restore the selected song in the UI only. Do not contact the audio
    // server until the user explicitly presses Play.
    pendingResumeTime = Math.max(0, Number(saved.time) || 0);
    updateNowPlayingDetails();
    updatePlayButton();
    highlightCurrentTrack();
    setText("#connection-status", "LAST SESSION RESTORED");
  }

  /* ========================================================
     PLAYER CONTROLS — CORRECT HTML IDS
  ======================================================== */

  function lyricsCacheKey(track) {
    return [
      owner, repo, branch,
      track.path || "",
      track.sha || "",
      track.name || "",
      track.artist || "",
      track.album || ""
    ].map(value => String(value).trim().toLocaleLowerCase()).join("|");
  }

  function openLyricsCacheDB() {
    if (!window.indexedDB) return Promise.resolve(null);
    if (lyricsDBPromise) return lyricsDBPromise;

    lyricsDBPromise = new Promise(resolve => {
      let request;
      try {
        request = window.indexedDB.open(LYRICS_DB_NAME, LYRICS_DB_VERSION);
      } catch (error) {
        console.warn("Lyrics cache is unavailable:", error);
        lyricsDBPromise = null;
        resolve(null);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(LYRICS_STORE_NAME)) {
          db.createObjectStore(LYRICS_STORE_NAME, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          lyricsDBPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        console.warn("Could not open the persistent lyrics cache:", request.error);
        lyricsDBPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        console.warn("Lyrics cache opening is blocked by another tab.");
        resolve(null);
      };
    });

    return lyricsDBPromise;
  }

  function lyricsCacheEntryIsFresh(entry) {
    if (!entry || !Number.isFinite(Number(entry.cachedAt))) return false;
    const age = Date.now() - Number(entry.cachedAt);
    const maxAge = entry.notFound ? LYRICS_NOT_FOUND_TTL : LYRICS_CACHE_MAX_AGE;
    return age >= 0 && age < maxAge;
  }

  async function readLyricsCacheEntry(key) {
    const memoryEntry = lyricsCache.get(key);
    if (lyricsCacheEntryIsFresh(memoryEntry)) return memoryEntry;
    if (memoryEntry) lyricsCache.delete(key);

    const db = await openLyricsCacheDB();
    if (!db) return null;

    return await new Promise(resolve => {
      try {
        const transaction = db.transaction(LYRICS_STORE_NAME, "readonly");
        const request = transaction.objectStore(LYRICS_STORE_NAME).get(key);
        request.onsuccess = () => {
          const entry = request.result || null;
          if (lyricsCacheEntryIsFresh(entry)) {
            lyricsCache.set(key, entry);
            resolve(entry);
          } else {
            resolve(null);
          }
        };
        request.onerror = () => resolve(null);
        transaction.onabort = () => resolve(null);
        transaction.onerror = () => resolve(null);
      } catch (error) {
        console.warn("Lyrics cache read failed:", error);
        resolve(null);
      }
    });
  }

  async function writeLyricsCacheEntry(key, record, notFound = false) {
    const entry = {
      key,
      record: record || null,
      notFound: !!notFound,
      cachedAt: Date.now()
    };
    lyricsCache.set(key, entry);

    const db = await openLyricsCacheDB();
    if (!db) return;

    await new Promise(resolve => {
      try {
        const transaction = db.transaction(LYRICS_STORE_NAME, "readwrite");
        transaction.objectStore(LYRICS_STORE_NAME).put(entry);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
        transaction.onabort = () => resolve();
      } catch (error) {
        console.warn("Lyrics cache write failed:", error);
        resolve();
      }
    });
  }

  function normalizeLibrarySearch(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeLyricsMatchText(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase()
      .replace(/\b(official|video|lyrical|lyric|audio|full|hd|4k|8k|song)\b/g, " ")
      .replace(/[^\p{Script=Latin}\p{Script=Tamil}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function lyricsNameSimilarity(leftValue, rightValue) {
    const left = normalizeLyricsMatchText(leftValue);
    const right = normalizeLyricsMatchText(rightValue);
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.includes(right) || right.includes(left)) {
      return Math.min(left.length, right.length) / Math.max(left.length, right.length) * 0.22 + 0.78;
    }

    const leftTokens = [...new Set(left.split(" ").filter(Boolean))];
    const rightTokens = [...new Set(right.split(" ").filter(Boolean))];
    const common = leftTokens.filter(token => rightTokens.includes(token)).length;
    const tokenScore = common ? (2 * common) / (leftTokens.length + rightTokens.length) : 0;
    if (Math.max(left.length, right.length) > 90) return tokenScore;

    let previous = Array.from({length: right.length + 1}, (_, index) => index);
    for (let i = 1; i <= left.length; i++) {
      const current = [i];
      for (let j = 1; j <= right.length; j++) {
        const cost = left[i - 1] === right[j - 1] ? 0 : 1;
        current[j] = Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + cost
        );
      }
      previous = current;
    }
    const editScore = 1 - previous[right.length] / Math.max(left.length, right.length);
    return Math.max(tokenScore, editScore);
  }

  function cleanLyricsTitle(value) {
    return String(value || "")
      .replace(/\.(mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i, "")
      .replace(/\s*[\[(](mp3|mp4|720p|1080p|160k|320k|4k|8k)[^\])]*[\])]\s*/gi, " ")
      .replace(/\b(official\s+)?(lyrical\s+)?(video\s+song|lyric\s+video|official\s+video|full\s+video|video\s+song|video|audio)\b.*$/i, "")
      .replace(/[_|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getLyricsTitleCandidates(track) {
    const names = [];
    const seen = new Set();
    const add = value => {
      const cleaned = cleanLyricsTitle(value);
      const key = normalizeLyricsMatchText(cleaned);
      if (cleaned.length >= 2 && key && !seen.has(key)) {
        seen.add(key);
        names.push(cleaned);
      }
    };

    const fileBase = String(track.filename || track.path || "").split("/").pop();
    const withoutExtension = fileBase.replace(/\.[^.]+$/, "");
    const fallbackBase = withoutExtension.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    const taggedTitle = track.name && normalizeLyricsMatchText(track.name) !== normalizeLyricsMatchText(fallbackBase);

    if (taggedTitle) add(track.name);
    add(track.title);
    add(track.movieTitle && track.name ? track.name : "");

    const segments = withoutExtension.split(/\s*[_|]\s*/);
    for (const segment of segments.slice(0, 7)) {
      const dashParts = segment.split(/\s+-\s+/).map(part => part.trim()).filter(Boolean);
      if (dashParts.length > 1) {
        add(dashParts.slice(1).join(" "));
        add(dashParts.slice(1).join(" ").replace(/\b(video|song|lyrical|official)\b.*$/i, ""));
      }
      add(segment);
    }
    add(filenameTitle(fileBase));
    if (!taggedTitle) add(track.name);
    return names.slice(0, 7);
  }

  function isUnknownLyricsMetadata(value) {
    const text = String(value || "").trim().toLowerCase();
    return !text || /^(unknown|unknown artist|unknown album|various artists|msmi uploads|unknown title)$/i.test(text);
  }

  function scoreLyricsCandidate(record, track, titleCandidates, duration) {
    if (!record || record.instrumental) return -1;
    const recordTitle = record.trackName || record.name || "";
    const titleScore = Math.max(0, ...titleCandidates.map(candidate =>
      lyricsNameSimilarity(candidate, recordTitle)
    ));
    if (titleScore < 0.54) return -1;

    const expectedArtist = isUnknownLyricsMetadata(track.artist) ? "" : track.artist;
    const actualArtist = record.artistName || "";
    const expectedAlbum = isUnknownLyricsMetadata(track.album) ? "" : track.album;
    const actualAlbum = record.albumName || "";
    const artistScore = expectedArtist && actualArtist
      ? lyricsNameSimilarity(expectedArtist, actualArtist)
      : 0.5;
    const albumScore = expectedAlbum && actualAlbum
      ? lyricsNameSimilarity(expectedAlbum, actualAlbum)
      : 0.5;

    if (expectedArtist && actualArtist && artistScore < 0.20) return -1;

    let score = titleScore * 0.78 + artistScore * 0.15 + albumScore * 0.07;
    if (record.syncedLyrics) score += 0.05;
    else if (record.plainLyrics) score += 0.01;

    const recordDuration = Number(record.duration || 0);
    if (duration > 0 && recordDuration > 0) {
      const difference = Math.abs(duration - recordDuration);
      if (difference <= 2) score += 0.05;
      else if (difference > 12) score -= 0.06;
    }
    return score;
  }

  function chooseLyricsSearchResult(records, track, titleCandidates, duration) {
    if (!Array.isArray(records)) return null;
    let best = null;
    let bestScore = -1;
    for (const record of records) {
      const score = scoreLyricsCandidate(record, track, titleCandidates, duration);
      if (score > bestScore) {
        best = record;
        bestScore = score;
      }
    }
    return best && bestScore >= 0.60 ? {record: best, score: bestScore} : null;
  }

  async function requestLRCLIB(url) {
    const makeRequest = async () => {
      const wait = Math.max(0, 350 - (Date.now() - lastLyricsRequestAt));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      lastLyricsRequestAt = Date.now();

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch(url, {
          headers: {
            "Accept": "application/json",
            "X-User-Agent": "MSMIMUSIC/1.1 (https://github.com/shekmohammedirfan/MSMIMUSIC)"
          },
          signal: controller.signal,
          cache: "no-store"
        });

        if (response.status === 404) return null;
        if (response.status === 429) {
          return {rateLimited: true, retryAfter: response.headers.get("Retry-After") || "2"};
        }
        if (!response.ok) throw new Error("LRCLIB returned HTTP " + response.status);
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().includes("json")) {
          throw new Error("LRCLIB returned a non-JSON response");
        }
        return await response.json();
      } finally {
        clearTimeout(timeout);
      }
    };

    let result = await makeRequest();
    if (result?.rateLimited) {
      const seconds = Number(result.retryAfter);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : 2000;
      await new Promise(resolve => setTimeout(resolve, Math.min(10000, Math.max(1200, delay))));
      result = await makeRequest();
      if (result?.rateLimited) throw new Error("LRCLIB rate limit reached; retry later.");
    }
    return result;
  }

  function waitForCurrentTrackDuration(track, timeoutMs = 2600) {
    const readyDuration = () => {
      if (tracks[currentIndex]?.path !== track.path || audio.readyState < 1) return 0;
      const value = Number(audio.duration);
      return Number.isFinite(value) && value > 0 && value < 3601 ? Math.round(value) : 0;
    };
    const immediate = readyDuration();
    if (immediate) return Promise.resolve(immediate);

    return new Promise(resolve => {
      let finished = false;
      let timeout;
      const finish = value => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        audio.removeEventListener("loadedmetadata", onMetadata);
        resolve(value || 0);
      };
      const onMetadata = () => {
        if (tracks[currentIndex]?.path !== track.path) return finish(0);
        finish(readyDuration());
      };
      audio.addEventListener("loadedmetadata", onMetadata);
      timeout = setTimeout(() => finish(readyDuration()), timeoutMs);
    });
  }

  async function findLyricsRecord(track, titleCandidates) {
    if (!titleCandidates.length) return null;
    const knownArtist = !isUnknownLyricsMetadata(track.artist);
    const knownAlbum = !isUnknownLyricsMetadata(track.album);
    const duration = await waitForCurrentTrackDuration(track);
    if (lyricsTrackPath !== track.path) return null;

    if (duration > 0 && knownArtist) {
      const exactParams = new URLSearchParams({
        track_name: titleCandidates[0],
        artist_name: track.artist,
        duration: String(duration)
      });
      if (knownAlbum) exactParams.set("album_name", track.album);
      const exact = await requestLRCLIB("https://lrclib.net/api/get?" + exactParams.toString());
      if (exact?.syncedLyrics || exact?.plainLyrics) return exact;
    }

    let bestRecord = null;
    let bestScore = -1;
    const searchNames = titleCandidates.slice(0, 4);

    for (const title of searchNames) {
      if (lyricsTrackPath !== track.path) return null;
      const params = new URLSearchParams({track_name: title});
      if (knownArtist) params.set("artist_name", track.artist);
      if (knownAlbum) params.set("album_name", track.album);
      const records = await requestLRCLIB("https://lrclib.net/api/search?" + params.toString());
      const match = chooseLyricsSearchResult(records, track, titleCandidates, duration);
      if (match && match.score > bestScore) {
        bestRecord = match.record;
        bestScore = match.score;
      }
      if (match?.record?.syncedLyrics && match.score >= 0.82) return match.record;
    }

    if (!bestRecord?.syncedLyrics) {
      const broadQueries = [
        [titleCandidates[0], knownArtist ? track.artist : "", knownAlbum ? track.album : ""].filter(Boolean).join(" "),
        [titleCandidates[1], knownArtist ? track.artist : "", knownAlbum ? track.album : ""].filter(Boolean).join(" ")
      ].filter((value, index, list) => value && list.indexOf(value) === index);

      for (const broadQuery of broadQueries) {
        if (lyricsTrackPath !== track.path) return null;
        const records = await requestLRCLIB("https://lrclib.net/api/search?q=" + encodeURIComponent(broadQuery));
        const match = chooseLyricsSearchResult(records, track, titleCandidates, duration);
        if (match && match.score > bestScore) {
          bestRecord = match.record;
          bestScore = match.score;
        }
        if (match?.record?.syncedLyrics && match.score >= 0.80) return match.record;
      }
    }
    return bestRecord;
  }

  async function requestLyricsOVH(track, titleCandidates, fallbackArtist = "") {
    const knownArtist = !isUnknownLyricsMetadata(track.artist) ? track.artist : fallbackArtist;
    const query = [titleCandidates[0] || "", knownArtist || "", track.album || ""]
      .filter(value => value && !isUnknownLyricsMetadata(value)).join(" ");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      if (!knownArtist && query) {
        const suggestionResponse = await fetch(
          "https://api.lyrics.ovh/suggest/" + encodeURIComponent(query),
          { headers: { "Accept": "application/json" }, signal: controller.signal, cache: "no-store" }
        );
        if (suggestionResponse.ok) {
          const suggestions = await suggestionResponse.json();
          const list = Array.isArray(suggestions?.data) ? suggestions.data : [];
          let best = null;
          let bestScore = 0;
          for (const item of list) {
            const artist = item?.artist?.name || "";
            const title = item?.title || "";
            const titleScore = Math.max(0, ...titleCandidates.map(candidate => lyricsNameSimilarity(candidate, title)));
            const score = titleScore + (artist ? 0.03 : 0);
            if (artist && title && score > bestScore) {
              best = { artist, title };
              bestScore = score;
            }
          }
          if (best && bestScore >= 0.62) {
            const lyricResponse = await fetch(
              "https://api.lyrics.ovh/v1/" + encodeURIComponent(best.artist) + "/" + encodeURIComponent(best.title),
              { headers: { "Accept": "application/json" }, signal: controller.signal, cache: "no-store" }
            );
            if (lyricResponse.ok) {
              const data = await lyricResponse.json();
              if (typeof data?.lyrics === "string" && data.lyrics.trim()) {
                return {
                  trackName: best.title,
                  artistName: best.artist,
                  albumName: track.album || "",
                  duration: Number(audio.duration || 0),
                  instrumental: false,
                  plainLyrics: data.lyrics.trim(),
                  syncedLyrics: null,
                  source: "lyrics.ovh"
                };
              }
            }
          }
        }
      } else if (knownArtist) {
        for (const title of titleCandidates.slice(0, 3)) {
          const lyricResponse = await fetch(
            "https://api.lyrics.ovh/v1/" + encodeURIComponent(knownArtist) + "/" + encodeURIComponent(title),
            { headers: { "Accept": "application/json" }, signal: controller.signal, cache: "no-store" }
          );
          if (lyricResponse.status === 404) continue;
          if (!lyricResponse.ok) continue;
          const data = await lyricResponse.json();
          if (typeof data?.lyrics === "string" && data.lyrics.trim()) {
            return {
              trackName: title,
              artistName: knownArtist,
              albumName: track.album || "",
              duration: Number(audio.duration || 0),
              instrumental: false,
              plainLyrics: data.lyrics.trim(),
              syncedLyrics: null,
              source: "lyrics.ovh"
            };
          }
        }
      }
    } catch (error) {
      if (error?.name !== "AbortError") console.info("lyrics.ovh fallback:", error.message || error);
    } finally {
      clearTimeout(timeout);
    }
    return null;
  }

  function parsePlainLyrics(value, duration) {
    const lines = String(value || "")
      .replace(/\r/g, "")
      .split("\n")
      .map(line => line.trim())
      .filter(line => line.length > 1)
      .filter(line => !/^(lyrics|verse\s*\d*|chorus|bridge|intro|outro|written by|produced by)\s*:?$/i.test(line))
      .filter(line => /[\p{Script=Latin}\p{Script=Tamil}]/u.test(line));
    if (!lines.length) return [];

    // Plain lyrics have no timestamps. Distribute lines across the track using
    // their relative length; label the mode as estimated, never true-sync.
    const trackDuration = Number(duration || audio.duration || 0);
    const weights = lines.map(line => Math.max(8, Math.min(70, line.length)));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let elapsed = 0;
    return lines.map((text, index) => {
      const item = { time: trackDuration > 0 ? (elapsed / totalWeight) * trackDuration : index * 4.5, text };
      elapsed += weights[index];
      return item;
    });
  }

  function parseSynchronizedLyrics(value) {
    const source = String(value || "");
    const offsetMatch = source.match(/\[offset:([+-]?\d+)\]/i);
    const offsetSeconds = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
    const timestampPattern = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
    const wordTimestampPattern = /<\d{1,3}:[0-5]?\d(?:[.:]\d{1,3})?>/g;
    const lines = [];

    for (const rawLine of source.split(/\r?\n/)) {
      const timestamps = [...rawLine.matchAll(timestampPattern)];
      if (!timestamps.length) continue;
      const text = rawLine
        .replace(timestampPattern, "")
        .replace(wordTimestampPattern, "")
        .trim();
      if (!text || !/[\p{Script=Latin}\p{Script=Tamil}]/u.test(text)) continue;

      for (const match of timestamps) {
        const fraction = String(match[3] || "0").padEnd(3, "0").slice(0, 3);
        const seconds = Number(match[1]) * 60 + Number(match[2]) +
          Number("0." + fraction) + offsetSeconds;
        if (Number.isFinite(seconds) && seconds >= 0) lines.push({time: seconds, text});
      }
    }
    return lines.sort((left, right) => left.time - right.time);
  }

  async function loadTrackLyrics(track) {
    if (!track?.path) return;
    lyricsTrackPath = track.path;
    activeLyrics = [];
    activeLyricsMode = "none";
    const line = $("#player-lyrics-line");
    const modeLabel = $("#player-lyrics-source");
    if (line) line.textContent = "Searching Tamil / English lyrics…";
    if (modeLabel) modeLabel.textContent = "SEARCHING";

    try {
      // Wait for the selected track's ID3 tags. This fixes false negatives
      // caused by searching before artist and track title metadata are ready.
      if (navigator.onLine && !track.metadataLoaded && !track.storagePath) {
        await loadTrackMetadataJob(track).catch(error => {
          console.info("Lyrics metadata fallback:", error.message || error);
        });
      }
      if (lyricsTrackPath !== track.path) return;

      const key = lyricsCacheKey(track);
      let entry = await readLyricsCacheEntry(key);
      if (!entry) {
        if (!navigator.onLine) {
          if (line) line.textContent = "Connect to the internet to find lyrics";
          if (modeLabel) modeLabel.textContent = "OFFLINE";
          return;
        }

        let pending = lyricsInFlight.get(key);
        if (!pending) {
          pending = (async () => {
            const titleCandidates = getLyricsTitleCandidates(track);
            let record = await findLyricsRecord(track, titleCandidates);
            if (!record?.syncedLyrics && !record?.plainLyrics && !record?.instrumental) {
              const artistFallback = record?.artistName || "";
              const fallback = await requestLyricsOVH(track, titleCandidates, artistFallback);
              if (fallback) record = fallback;
            }
            if (record) await writeLyricsCacheEntry(key, record, false);
            else await writeLyricsCacheEntry(key, null, true);
            return { record: record || null, notFound: !record };
          })();
          lyricsInFlight.set(key, pending);
        }
        try {
          const result = await pending;
          entry = {
            key,
            record: result.record,
            notFound: result.notFound,
            cachedAt: Date.now()
          };
          lyricsCache.set(key, entry);
        } finally {
          if (lyricsInFlight.get(key) === pending) lyricsInFlight.delete(key);
        }
      }

      if (lyricsTrackPath !== track.path) return;
      const record = entry?.record;
      if (!record) {
        if (line) line.textContent = "Lyrics not available in the connected databases yet";
        if (modeLabel) modeLabel.textContent = "NOT FOUND";
        return;
      }
      if (record.instrumental) {
        if (line) line.textContent = "Instrumental track";
        if (modeLabel) modeLabel.textContent = "INSTRUMENTAL";
        return;
      }

      activeLyrics = parseSynchronizedLyrics(record.syncedLyrics);
      if (activeLyrics.length) {
        activeLyricsMode = "synced";
        if (modeLabel) modeLabel.textContent = "SYNCED LYRICS";
      } else if (record.plainLyrics) {
        activeLyrics = parsePlainLyrics(record.plainLyrics, record.duration);
        activeLyricsMode = activeLyrics.length ? "estimated" : "none";
        if (modeLabel) modeLabel.textContent = activeLyrics.length ? "ESTIMATED TIMING" : "LYRICS";
      }

      if (!activeLyrics.length) {
        if (line) line.textContent = "Lyrics found, but no readable Tamil / English lines";
        return;
      }
      updateSynchronizedLyric();
    } catch (error) {
      if (lyricsTrackPath === track.path && line) {
        line.textContent = error?.name === "AbortError"
          ? "Lyrics search timed out · try again"
          : "Lyrics temporarily unavailable";
        if (modeLabel) modeLabel.textContent = "RETRY LATER";
      }
      console.info("MSMI lyrics lookup:", error.message || error);
    }
  }

  function updateSynchronizedLyric() {
    const line = $("#player-lyrics-line");
    if (!line || !activeLyrics.length) return;
    const time = Number(audio.currentTime || 0);
    let low = 0, high = activeLyrics.length - 1, found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (activeLyrics[mid].time <= time + 0.08) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const text = found >= 0 ? activeLyrics[found].text : "♪";
    if (line.textContent !== text) line.textContent = text;
  }

  async function playTrack(index) {
    if (index < 0 || index >= tracks.length) return;

    const track = tracks[index];

    // Android WebView must use the native HTML media pipeline. Do not wait
    // for Web Audio or IndexedDB while the user's Play tap is still active.
    if (audioPreset !== "original") {
      ensureAudioProcessing();
      await resumeAudioProcessing();
    }

    currentIndex = index;
    lyricsTrackPath = "";
    activeLyrics = [];
    rememberRecentTrack(track);
    updateNowPlayingDetails();
    highlightCurrentTrack();

    let offlineURL = null;
    if (navigator.onLine) {
      // Never wait for IndexedDB on an online Play tap. Stream immediately;
      // use an offline blob only when it is already open in memory.
      offlineURL = offlineObjectURLs.get(track.path) || null;
    } else {
      offlineURL = await getOfflineURL(track).catch(() => null);
    }

    if (!navigator.onLine && !offlineURL) {
      toast("This song is not downloaded. Connect to the internet or download it for offline playback.");
      return;
    }

    const playbackURL = offlineURL || track.url;
    // Start buffering the chosen song as soon as its source is assigned.
    // Actual playback start still depends on the connection and CDN latency.
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.crossOrigin = "anonymous";

    if (audio.src !== playbackURL) {
      audio.pause();
      audio.src = playbackURL;
      audio.load();
    }
    loadTrackLyrics(track);

    if (pendingResumeTime > 0) {
      const resumeAt = pendingResumeTime;
      pendingResumeTime = 0;
      const applyResume = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          audio.currentTime = Math.min(resumeAt, Math.max(0, audio.duration - 0.25));
        }
        audio.removeEventListener("loadedmetadata", applyResume);
      };
      if (audio.readyState >= 1) applyResume();
      else audio.addEventListener("loadedmetadata", applyResume);
    }

    try {
      // On Android this is reached synchronously from the user's tap for
      // online tracks, preserving the WebView media activation.
      await audio.play();
      updatePlayButton();
      updateNowPlayingDetails();
      highlightCurrentTrack();
      renderExpandedQueue();
    } catch (error) {
      console.error("Audio playback error:", error);

      // jsDelivr is primary on Android. Retry GitHub Raw if the CDN fails.
      if (!offlineURL && !track.streamFallbackRetried) {
        track.streamFallbackRetried = true;
        const fallbackURL = audio.currentSrc.includes("cdn.jsdelivr.net")
          ? githubRawFileURL(track)
          : cdnFileURL(track);
        if (fallbackURL && fallbackURL !== playbackURL) {
          try {
            setText("#connection-status", "RETRYING MUSIC STREAM");
            audio.pause();
            audio.src = fallbackURL;
            audio.load();
            await audio.play();
            updatePlayButton();
            updateNowPlayingDetails();
            highlightCurrentTrack();
            renderExpandedQueue();
            toast("Playing through the backup music server.");
            return;
          } catch (fallbackError) {
            console.error("Backup audio stream failed:", fallbackError);
          }
        }
      }

      const mediaError = audio.error?.code;
      const details = mediaError === 2
        ? "Network error while loading the song."
        : mediaError === 3
          ? "This audio file could not be decoded."
          : mediaError === 4
            ? "This audio format or stream is not supported."
            : "Check your internet connection and try again.";
      toast(`Unable to play ${track.name}. ${details}`);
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
    // Drive the top hero vinyl, equalizer and glow from the real audio state.
    document.querySelector(".hero")?.classList.toggle("is-playing", !audio.paused);
  }

  async function togglePlay() {
    if (!audio.src) {
      if (tracks.length) await playTrack(0);
      return;
    }

    if (audio.paused) {
      try {
        await resumeAudioProcessing();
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
    return Array.isArray(activeQueue) ? activeQueue : tracks.map((_, index) => index);
  }

  function setPlaybackQueue(indexes, source = null) {
    const valid = [], seen = new Set();
    (indexes || []).forEach(value => {
      const index = Number(value);
      if (Number.isInteger(index) && index >= 0 && index < tracks.length && !seen.has(index)) {
        seen.add(index); valid.push(index);
      }
    });
    activeQueue = valid;
    activeQueueSource = source ? { ...source, trackIndexes: valid.slice() } : null;
  }

  function prepareQueueForTrack(index) {
    if (currentView === "album-detail" && currentAlbum) {
      setPlaybackQueue(currentAlbum.tracks.map(track => tracks.indexOf(track)).filter(i => i >= 0),
        { type: "album", name: currentAlbum.name, artist: currentAlbum.artist });
      return;
    }
    if (currentView === "artist-detail" && currentArtist) {
      setPlaybackQueue(currentArtist.tracks.map(track => tracks.indexOf(track)).filter(i => i >= 0),
        { type: "artist", name: currentArtist.name });
      return;
    }
    if (currentView === "favorites") {
      setPlaybackQueue(tracks.map((track, i) => favorites.has(track.id) ? i : -1).filter(i => i >= 0),
        { type: "favorites", name: "Favorites" });
      return;
    }
    if ((currentView === "playlists" || currentView === "community") &&
        Array.isArray(activeQueue) && activeQueue.includes(index)) return;
    setPlaybackQueue(tracks.map((_, i) => i), { type: "library", name: "All Music" });
  }

  function addTrackToQueue(index, playNext = false) {
    if (!Number.isInteger(index) || index < 0 || index >= tracks.length) return;
    if (index === currentIndex) { toast("This song is already playing."); return; }
    const queue = queueIndexes().slice();
    const existing = queue.indexOf(index);
    if (existing >= 0) queue.splice(existing, 1);
    const currentPosition = queue.indexOf(currentIndex);
    queue.splice(playNext ? (currentPosition >= 0 ? currentPosition + 1 : 0) : queue.length, 0, index);
    activeQueue = queue;
    if (!activeQueueSource) activeQueueSource = { type: "library", name: "Play queue" };
    renderExpandedQueue();
    toast(playNext ? "Added as the next song." : "Added to play queue.");
  }

  function moveQueuePosition(from, to) {
    const queue = queueIndexes().slice();
    if (from < 0 || to < 0 || from >= queue.length || to >= queue.length || from === to) return;
    const moved = queue.splice(from, 1)[0];
    queue.splice(to, 0, moved);
    activeQueue = queue;
    renderExpandedQueue();
  }

  function removeQueuedTrack(index) {
    if (index === currentIndex) { toast("The currently playing song stays in the queue."); return; }
    activeQueue = queueIndexes().filter(item => item !== index);
    renderExpandedQueue();
    toast("Song removed from the queue.");
  }

  async function openSongSource(index) {
    const track = tracks[index];
    if (!track) return;
    const source = activeQueueSource;
    if (source && (source.trackIndexes || activeQueue || []).includes(index)) {
      if (source.type === "playlist" && source.id) { await openPlaylist(source.id); return; }
      if (source.type === "recently-added") { openRecentlyAddedPlaylist(); return; }
      if (source.type === "album") {
        const album = getAlbums().find(item => item.tracks.some(song => song.path === track.path));
        if (album) {
          currentAlbum = album; currentView = "album-detail";
          setText("#view-title", album.name); renderAlbumDetail(album); return;
        }
      }
      if (source.type === "artist") {
        const artist = getArtists().find(item => item.name === source.name);
        if (artist) {
          currentArtist = artist; currentView = "artist-detail";
          setText("#view-title", artist.name); renderTracks(artist.tracks); return;
        }
      }
    }
    const album = getAlbums().find(item => item.tracks.some(song => song.path === track.path));
    if (album) {
      currentAlbum = album; currentView = "album-detail";
      setPlaybackQueue(album.tracks.map(item => tracks.indexOf(item)).filter(i => i >= 0),
        { type: "album", name: album.name, artist: album.artist });
      setText("#view-title", album.name); renderAlbumDetail(album);
    } else toast("No matching album or playlist was found for this song.");
  }

  function chooseRelatedTrack(currentTrack, queue) {
    if (!currentTrack || tracks.length < 2) return -1;
    if (relatedHistory.size >= tracks.length - 1) relatedHistory.clear();
    const queued = new Set(queue);
    let candidates = tracks.map((track, index) => ({ track, index }))
      .filter(item => item.index !== currentIndex && !relatedHistory.has(item.track.path) && !queued.has(item.index));
    if (!candidates.length) candidates = tracks.map((track, index) => ({ track, index }))
      .filter(item => item.index !== currentIndex && !relatedHistory.has(item.track.path));
    if (!candidates.length) return -1;
    const artist = String(currentTrack.artist || "").trim().toLowerCase();
    const album = String(currentTrack.album || "").trim().toLowerCase();
    const genre = String(currentTrack.genre || "").trim().toLowerCase();
    const scored = candidates.map(item => ({ ...item, score:
      (album && String(item.track.album || "").trim().toLowerCase() === album ? 5 : 0) +
      (artist && String(item.track.artist || "").trim().toLowerCase() === artist ? 3 : 0) +
      (genre && String(item.track.genre || "").trim().toLowerCase() === genre ? 2 : 0)
    }));
    const bestScore = Math.max(...scored.map(item => item.score));
    const pool = bestScore > 0 ? scored.filter(item => item.score === bestScore) : scored;
    return pool[Math.floor(Math.random() * pool.length)].index;
  }

  function nextTrack() {
    const queue = queueIndexes();
    if (!queue.length) return;
    if (repeat === 2 && currentIndex >= 0) { playTrack(currentIndex); return; }
    const position = queue.indexOf(currentIndex);
    let nextPosition = shuffle ? Math.floor(Math.random() * queue.length) : position + 1;
    if (nextPosition >= queue.length) {
      if (repeat === 1) nextPosition = 0;
      else {
        const currentTrack = tracks[currentIndex];
        const relatedIndex = chooseRelatedTrack(currentTrack, queue);
        if (relatedIndex >= 0) {
          relatedHistory.add(currentTrack?.path);
          setPlaybackQueue([...queue, relatedIndex], { type: "related", name: `Related to ${currentTrack?.name || "your song"}` });
          playTrack(relatedIndex);
        }
        return;
      }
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
    const player = $("#expanded-player"), list = $("#expanded-queue-list");
    if (!list || player?.classList.contains("hidden")) return;
    const queue = queueIndexes();
    renderExpandedPlaylist();
    setText("#expanded-queue-count", `${queue.length} songs`);
    list.innerHTML = queue.map((index, position) => {
      const track = tracks[index];
      if (!track) return "";
      return `
        <div class="queue-item" data-queue-item data-queue-position="${position}" draggable="true">
          <span class="queue-drag-handle" aria-label="Drag to reorder" title="Drag to reorder">⠿</span>
          <button class="queue-track ${index === currentIndex ? "active" : ""}" data-queue-index="${index}">
            <span class="queue-number">${String(position + 1).padStart(2,"0")}</span>
            ${cover(track, "queue-cover")}
            <span class="queue-track-copy"><strong>${escapeHTML(track.name)}</strong><small>${escapeHTML(track.artist)}</small></span>
            <span class="queue-playing">${index === currentIndex ? "♫" : ""}</span>
          </button>
          <button class="queue-item-more" data-song-menu="${index}" aria-label="More options">•••</button>
          <button class="queue-item-remove" data-queue-remove="${index}" aria-label="Remove from queue">×</button>
        </div>
      `;
    }).join("") || '<p class="queue-empty">Your queue is empty.</p>';
  }

  function renderExpandedPlaylist() {
    const player = $("#expanded-player"), list = $("#expanded-playlist-list");
    if (!list || player?.classList.contains("hidden")) return;
    const queue = queueIndexes();
    setText("#expanded-playlist-title", activeQueueSource?.name || "All Music");
    setText("#expanded-playlist-count", `${queue.length} songs in this playlist`);
    const playAll = $("#expanded-playlist-playall");
    if (playAll) playAll.disabled = queue.length === 0;
    list.innerHTML = queue.map((index, position) => {
      const track = tracks[index];
      if (!track) return "";
      return `
        <button type="button" class="expanded-playlist-song ${index === currentIndex ? "is-current" : ""}" data-expanded-playlist-song="${index}">
          <span class="expanded-playlist-number">${String(position + 1).padStart(2,"0")}</span>
          ${cover(track, "expanded-playlist-cover")}
          <span class="expanded-playlist-copy"><strong>${escapeHTML(track.name)}</strong><small>${escapeHTML(track.artist)}</small></span>
          <span class="expanded-playlist-state">${index === currentIndex ? "♫ NOW PLAYING" : "▶"}</span>
        </button>
      `;
    }).join("") || '<p class="queue-empty">No songs in this playlist.</p>';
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
      toast("Playlists are unavailable in this public player.");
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
      const recentlyAdded = getRecentlyAddedTracks(24);
      container.innerHTML = `
        <div class="msmi-playlist-grid">
          <button class="msmi-playlist-card msmi-smart-playlist-card" data-open-smart-playlist="recently-added" type="button">
            <div class="playlist-art recently-added-art">♫</div>
            <strong>Recently Added</strong>
            <span>New songs in your library</span>
            <small>SMART PLAYLIST · ${recentlyAdded.length} SONGS</small>
          </button>
        </div>
        <div class="empty-state">
          <h3>No playlists yet</h3>
          <p>Create a playlist and share your music with everyone.</p>
          <button class="primary-button" id="create-playlist-button">CREATE PLAYLIST</button>
        </div>
      `;
      setText("#track-count", "0");
      return;
    }

    container.innerHTML = `
      <div class="msmi-playlist-grid">
        <button class="msmi-playlist-card msmi-smart-playlist-card" data-open-smart-playlist="recently-added" type="button">
          <div class="playlist-art recently-added-art">♫</div>
          <strong>Recently Added</strong>
          <span>New songs in your library</span>
          <small>SMART PLAYLIST · ${recentlyAdded.length} SONGS</small>
        </button>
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

  function openRecentlyAddedPlaylist() {
    const container = $("#track-list");
    if (!container) return;
    const recent = getRecentlyAddedTracks(24);
    const recentAlbums = getAlbums();
    setPlaybackQueue(recent.map(track => tracks.indexOf(track)).filter(index => index >= 0),
      { type: "recently-added", name: "Recently Added" });
    currentPlaylist = null;
    container.classList.remove("discover-list-view");
    container.innerHTML = `
      <button class="back-collection" data-view="playlists">← BACK TO PLAYLISTS</button>
      <div class="playlist-detail-head recently-added-detail">
        <div class="playlist-art large recently-added-art">♫</div>
        <div class="playlist-detail-copy">
          <div class="eyebrow">MSMI MUSIC SMART PLAYLIST</div>
          <h2>Recently Added</h2>
          <p>Newest songs added to your library</p>
          <p>${recent.length} songs</p>
          <div class="playlist-detail-actions"><button class="primary-button" data-play-recently-added>▶ PLAY ALL</button></div>
        </div>
      </div>
      <div class="discover-track-grid recently-added-track-grid">${recent.map(track => recentlyAddedTrackCard(track, recentAlbums)).join("")}</div>
      ${recent.length ? "" : '<p class="recently-added-empty">New uploads and songs detected during library refresh will appear here.</p>'}
    `;
    setText("#track-count", String(recent.length));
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
    setPlaybackQueue((data || []).map(song =>
      tracks.findIndex(track => track.path === song.song_path)
    ).filter(index => index >= 0), { type: "playlist", id: playlist.id, name: playlist.name });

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
             <button class="text-button" data-download-current-playlist>⇩ SAVE OFFLINE</button>
            ${(playlist.user_id === profile.id || (isAdmin && playlist.is_admin_playlist))
              ? '<button class="text-button" data-add-to-open-playlist>＋ ADD SONGS</button>'
              : ""}
            ${(playlist.user_id === profile.id || isAdmin)
              ? '<button class="text-button" data-rename-current-playlist>✎ RENAME</button><button class="text-button danger-action" data-delete-current-playlist>DELETE PLAYLIST</button>'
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
          <input type="checkbox" aria-label="Select ${escapeHTML(track.name)}" data-playlist-picker-select="${index}" ${playlistPickerSelected.has(index) ? "checked" : ""} ${added ? "disabled" : ""}>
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
    setText("#playlist-picker-count", `${matches.length} songs · ${playlistPickerSelected.size} selected`);
    const addSelected = $("#add-selected-playlist-songs");
    if (addSelected) { addSelected.textContent = `＋ ADD SELECTED (${playlistPickerSelected.size})`; addSelected.disabled = playlistPickerSelected.size === 0; }
  }

  async function addSelectedSongsToPlaylist() {
    if (!currentPlaylist || !supabase) return;
    const existing = new Set((window.MSMI_CURRENT_PLAYLIST_SONGS || []).map(song => song.song_path));
    const chosen = [...playlistPickerSelected].map(index => tracks[index]).filter(track => track && !existing.has(track.path));
    if (!chosen.length) { toast("Select songs that are not already in this playlist."); return; }
    const { data: lastSong, error: orderError } = await supabase.from("music_playlist_songs")
      .select("position").eq("playlist_id", currentPlaylist.id)
      .order("position", { ascending: false }).limit(1).maybeSingle();
    if (orderError) { toast("Could not read playlist order: " + orderError.message); return; }
    const firstPosition = Number(lastSong?.position || 0) + 1;
    const rows = chosen.map((track, offset) => ({
      playlist_id: currentPlaylist.id, song_path: track.path, song_title: track.name,
      artist: track.artist, album: track.album, artwork: track.art || "", position: firstPosition + offset
    }));
    const { error } = await supabase.from("music_playlist_songs").insert(rows);
    if (error) { toast("Could not add selected songs: " + error.message); return; }
    playlistPickerSelected.clear();
    const refreshed = await supabase.from("music_playlist_songs").select("*")
      .eq("playlist_id", currentPlaylist.id).order("position", { ascending: true });
    if (!refreshed.error) window.MSMI_CURRENT_PLAYLIST_SONGS = refreshed.data || [];
    renderPlaylistSongPicker($("#playlist-song-search")?.value || "");
    toast(`${chosen.length} songs added to playlist.`);
  }

  function showPlaylistSongPicker() {
    if (!currentPlaylist) { toast("Open a playlist first."); return; }
    playlistPickerSelected.clear();
    if (currentPlaylist.user_id !== profile.id && !(isAdmin && currentPlaylist.is_admin_playlist)) {
      toast("Only the playlist owner can add songs.");
      return;
    }
    showModal(`
      <div class="eyebrow">PLAYLIST LIBRARY</div>
      <h2>Add songs</h2>
      <p>Search your music library and add tracks to “${escapeHTML(currentPlaylist.name)}”.</p>
      <input id="playlist-song-search" class="playlist-song-search" type="search" placeholder="Search songs, artists or albums..." autocomplete="off">
      <div class="playlist-picker-toolbar"><span id="playlist-picker-count">0 songs</span><button id="add-selected-playlist-songs" class="offline-action primary" data-add-selected-playlist-songs disabled>＋ ADD SELECTED (0)</button></div>
      <div id="playlist-song-picker-list" class="playlist-song-picker-list"></div>
    `);
    renderPlaylistSongPicker("");
    $("#playlist-song-search")?.focus();
  }

  /* ========================================================
     SONG REQUESTS + USER FEEDBACK
  ======================================================== */

  function sendSongRequest(track = null) {
    showModal(`
      <div class="eyebrow">MUSIC REQUEST</div>
      <h2>Request a song</h2>
      <p>Tell the MSMI MUSIC admin which song you want added to the library.</p>
      <form id="song-request-form" class="msmi-form">
        <label for="song-request-name">SONG NAME</label>
        <input id="song-request-name" name="song_name" required maxlength="160"
          value="${escapeHTML(track?.name || "")}" placeholder="Enter song name">
        <label for="song-request-artist">ARTIST</label>
        <input id="song-request-artist" name="artist_name" maxlength="160"
          value="${escapeHTML(track?.artist === "Unknown Artist" ? "" : track?.artist || "")}"
          placeholder="Artist name (optional)">
        <label for="song-request-message">MESSAGE TO ADMIN</label>
        <textarea id="song-request-message" name="message" rows="3" maxlength="1000"
          placeholder="Album name, language, version, or any details (optional)"></textarea>
        <button class="primary-button msmi-form-submit" type="submit">SEND SONG REQUEST</button>
      </form>
    `);
    $("#song-request-name")?.focus();
  }

  async function submitSongRequestForm(form) {
    const name = form.querySelector('[name="song_name"]')?.value.trim();
    const artist = form.querySelector('[name="artist_name"]')?.value.trim() || "";
    const note = form.querySelector('[name="message"]')?.value.trim() || "";
    if (!name) { toast("Enter the song name."); return; }

    const button = form.querySelector('[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "SENDING..."; }

    const { error } = await supabase
      .from("music_song_requests")
      .insert({
        user_id: profile.id,
        username: profile.username,
        song_name: name,
        artist_name: artist,
        message: note,
        status: "pending"
      });

    if (error) {
      console.error(error);
      toast("Request failed: " + error.message);
      if (button) { button.disabled = false; button.textContent = "SEND SONG REQUEST"; }
      return;
    }

    closeModal();
    toast("Song request sent to the admin.");
  }

  function renderSongRequestView() {
    const container = $("#track-list");
    if (!container) return;
    container.innerHTML = `
      <div class="feedback-page">
        <div class="eyebrow">YOUR MUSIC. YOUR REQUEST.</div>
        <h2>Request a song</h2>
        <p>Can't find a track? Send the admin its name, artist and any useful details.</p>
        <button class="primary-button" data-open-song-request>＋ CREATE SONG REQUEST</button>
        <div class="request-tip"><strong>Tip</strong><span>Include the movie or album name and the exact version to help the admin find the correct track.</span></div>
      </div>
    `;
    setText("#track-count", "REQUEST");
  }

  async function submitFeedbackForm(form) {
    const subject = form.querySelector('[name="subject"]')?.value.trim() || "";
    const category = form.querySelector('[name="category"]')?.value || "general";
    const rating = Number(form.querySelector('[name="rating"]')?.value || 5);
    const messageText = form.querySelector('[name="message"]')?.value.trim() || "";

    if (messageText.length < 8) {
      toast("Please enter at least 8 characters of feedback.");
      return;
    }

    const button = form.querySelector('[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "SENDING..."; }

    const { error } = await supabase
      .from("music_feedback")
      .insert({
        user_id: profile.id,
        username: profile.username,
        category,
        rating: Math.min(5, Math.max(1, rating)),
        subject,
        message: messageText,
        status: "new"
      });

    if (error) {
      console.error(error);
      toast("Feedback could not be sent: " + error.message);
      if (button) { button.disabled = false; button.textContent = "SEND FEEDBACK"; }
      return;
    }

    form.reset();
    if (form.querySelector('[name="rating"]')) form.querySelector('[name="rating"]').value = "5";
    toast("Thank you. Your feedback was sent to the admin.");
    await renderFeedbackView();
  }

  async function renderFeedbackView() {
    const container = $("#track-list");
    if (!container) return;
    container.innerHTML = `
      <section class="feedback-page">
        <div class="eyebrow">HELP US IMPROVE</div>
        <h2>Feedback & support</h2>
        <p>Report a problem, suggest a feature, or tell us how your listening experience can improve.</p>
        <form id="music-feedback-form" class="msmi-form feedback-form">
          <label for="feedback-category">CATEGORY</label>
          <select id="feedback-category" name="category">
            <option value="general">General feedback</option>
            <option value="bug">Report a bug</option>
            <option value="music">Music / audio quality</option>
            <option value="feature">Feature suggestion</option>
            <option value="account">Account / login</option>
            <option value="playlist">Playlist issue</option>
          </select>
          <div class="feedback-form-row">
            <div><label for="feedback-subject">SUBJECT</label><input id="feedback-subject" name="subject" maxlength="140" placeholder="Short title (optional)"></div>
            <div><label for="feedback-rating">YOUR RATING</label><select id="feedback-rating" name="rating"><option value="5">★★★★★ Excellent</option><option value="4">★★★★☆ Good</option><option value="3">★★★☆☆ Okay</option><option value="2">★★☆☆☆ Poor</option><option value="1">★☆☆☆☆ Bad</option></select></div>
          </div>
          <label for="feedback-message">YOUR FEEDBACK</label>
          <textarea id="feedback-message" name="message" required minlength="8" maxlength="2000" rows="5" placeholder="Describe your experience or suggestion..."></textarea>
          <button class="primary-button msmi-form-submit" type="submit">SEND FEEDBACK</button>
        </form>
        <div class="feedback-history">
          <h3>Your previous feedback</h3>
          <div id="my-feedback-list" class="feedback-history-list"><p>Loading your feedback...</p></div>
        </div>
      </section>
    `;

    const { data, error } = await supabase
      .from("music_feedback")
      .select("id, category, rating, subject, message, status, created_at, admin_reply")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(10);

    const list = $("#my-feedback-list");
    if (!list) return;
    if (error) {
      list.innerHTML = `<p class="feedback-error">Feedback history is unavailable. Run the latest SQL migration in Supabase.</p>`;
      return;
    }

    list.innerHTML = (data || []).map(item => `
      <article class="feedback-history-card">
        <div><strong>${escapeHTML(item.subject || item.category || "Feedback")}</strong><span class="admin-request-status ${escapeHTML(item.status)}">${escapeHTML(item.status)}</span></div>
        <p>${escapeHTML(item.message)}</p>
        ${item.admin_reply ? `<small>Admin reply: ${escapeHTML(item.admin_reply)}</small>` : ""}
      </article>
    `).join("") || '<p class="queue-empty">You have not sent feedback yet.</p>';
    setText("#track-count", String(data?.length || 0));
  }



  async function renderAdminMusicLibrary(content) {
    const result = await supabase.from("music_uploaded_songs")
      .select("id, storage_path, title, artist, album, file_size, created_at")
      .order("created_at", { ascending: false });
    if (result.error) {
      content.innerHTML = '<div class="admin-empty-state"><h3>Music upload storage is not ready</h3><p>' +
        escapeHTML(result.error.message) +
        '</p><small>Run supabase_music_management.sql in Supabase SQL Editor first.</small></div>';
      return;
    }

    content.innerHTML =
      '<section class="admin-upload-panel">' +
        '<div class="eyebrow">ADMIN MUSIC STUDIO</div>' +
        '<h3>Upload new music</h3>' +
        '<p>Upload an audio file and optional album artwork. New songs appear for all signed-in users automatically.</p>' +
        '<form id="admin-song-upload-form" class="msmi-form" enctype="multipart/form-data">' +
          '<label for="admin-song-file">AUDIO FILE</label>' +
          '<input id="admin-song-file" name="audio_file" type="file" accept=".mp3,.wav,.flac,.m4a,.aac,.ogg,.oga,.opus,audio/*" required>' +
          '<div class="admin-upload-fields">' +
            '<div><label for="admin-song-title">SONG TITLE</label><input id="admin-song-title" name="title" maxlength="180" placeholder="Auto from filename"></div>' +
            '<div><label for="admin-song-artist">ARTIST</label><input id="admin-song-artist" name="artist" maxlength="180" placeholder="Unknown Artist"></div>' +
            '<div><label for="admin-song-album">ALBUM</label><input id="admin-song-album" name="album" maxlength="180" placeholder="MSMI Uploads"></div>' +
          '</div>' +
          '<label for="admin-song-artwork">ALBUM COVER (OPTIONAL)</label>' +
          '<input id="admin-song-artwork" name="artwork_file" type="file" accept="image/jpeg,image/png,image/webp,image/avif">' +
          '<button class="primary-button msmi-form-submit" id="admin-song-upload-submit" type="submit">UPLOAD SONG TO MSMI MUSIC</button>' +
          '<small id="admin-upload-status" class="admin-upload-status">Audio files up to 250 MB. Original audio is stored without re-encoding.</small>' +
        '</form>' +
      '</section>' +
      '<section class="admin-uploaded-library"><div class="admin-library-heading"><h3>Uploaded songs</h3><span>' +
        (result.data || []).length + ' files</span></div><div id="admin-uploaded-song-list" class="admin-uploaded-song-list"></div></section>';


    // Admin-only album builder: select existing GitHub/Supabase tracks, assign
    // a movie title, and publish the grouped album to Discover for all users.
    const groupPanel = document.createElement("section");
    groupPanel.className = "admin-album-group-panel";
    groupPanel.innerHTML =
      '<div class="eyebrow">PUBLISH MOVIE ALBUMS</div>' +
      '<h3>Group songs into an album</h3>' +
      '<p>Select songs from the complete library, set the movie name, then publish the group to Discover.</p>' +
      '<form id="admin-album-group-form" class="msmi-form">' +
        '<div class="admin-upload-fields">' +
          '<div><label for="admin-movie-title">MOVIE / ALBUM NAME</label><input id="admin-movie-title" name="movie_title" maxlength="180" placeholder="e.g. Jailer" required></div>' +
          '<div><label for="admin-group-artist">ARTIST</label><input id="admin-group-artist" name="artist" maxlength="180" placeholder="Various Artists"></div>' +
        '</div>' +
        '<label for="admin-group-artwork">ALBUM ARTWORK URL (OPTIONAL)</label><input id="admin-group-artwork" name="artwork_url" type="url" placeholder="https://...">' +
        '<label class="admin-publish-toggle"><input name="published" type="checkbox" checked> PUBLISH THIS ALBUM IN DISCOVER</label>' +
        '<div class="admin-group-selection-head"><strong>Choose songs</strong><span id="admin-group-selected-count">0 selected · ' + tracks.length + ' available</span></div>' +
        '<input id="admin-album-group-search" type="search" placeholder="Search song, artist or current movie...">' +
        '<div class="admin-group-selection-actions"><button type="button" class="text-button" data-admin-group-select-all>SELECT ALL RESULTS</button><button type="button" class="text-button" data-admin-group-clear>CLEAR SELECTION</button></div>' +
        '<div id="admin-group-track-list" class="admin-group-track-list"></div>' +
        '<button type="submit" class="primary-button msmi-form-submit" id="admin-album-group-submit">SAVE & PUBLISH ALBUM</button>' +
        '<small class="admin-upload-status">Run supabase_music_album_groups.sql once in Supabase SQL Editor before publishing groups.</small>' +
      '</form>';
    content.insertBefore(groupPanel, content.querySelector(".admin-uploaded-library"));
    const groupList = groupPanel.querySelector("#admin-group-track-list");
    tracks.forEach((track, index) => {
      const row = document.createElement("label");
      row.className = "admin-group-track-row";
      row.dataset.adminGroupRow = "true";
      row.dataset.search = [track.name, track.artist, track.movieTitle, track.album].join(" ").toLowerCase();
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.adminGroupTrack = String(index);
      const copy = document.createElement("span");
      copy.className = "admin-group-track-copy";
      const title = document.createElement("strong");
      title.textContent = track.name || track.filename || "Untitled song";
      const movie = document.createElement("small");
      movie.textContent = (track.movieTitle || track.album || "No movie assigned") +
        " · " + (track.artist || "Unknown Artist");
      copy.append(title, movie);
      const state = document.createElement("span");
      state.className = "admin-group-track-status";
      state.textContent = offlineDownloadedPaths.has(track.path) ? "✓ SAVED" : "STREAMING";
      row.append(checkbox, copy, state);
      groupList.appendChild(row);
    });
    if (!tracks.length) {
      groupList.innerHTML = '<div class="admin-empty-state"><h3>Library is empty</h3><p>Refresh the music library before grouping songs.</p></div>';
    }
    updateAdminGroupSelectionCount();

    const list = content.querySelector("#admin-uploaded-song-list");
    (result.data || []).forEach(song => {
      const row = document.createElement("article");
      row.className = "admin-uploaded-song";
      const copy = document.createElement("div");
      copy.className = "admin-uploaded-song-copy";
      const title = document.createElement("strong");
      title.textContent = song.title || "Untitled song";
      const meta = document.createElement("small");
      meta.textContent = (song.artist || "Unknown Artist") + " · " + (song.album || "MSMI Uploads") +
        " · " + (Number(song.file_size || 0) / (1024 * 1024)).toFixed(1) + " MB";
      copy.append(title, meta);
      const remove = document.createElement("button");
      remove.className = "reject-action";
      remove.type = "button";
      remove.dataset.deleteUploadedSong = song.id;
      remove.textContent = "DELETE";
      row.append(copy, remove);
      list.appendChild(row);
    });
    if (!result.data?.length) {
      list.innerHTML = '<div class="admin-empty-state"><h3>No admin uploads yet</h3><p>Your uploaded songs will appear here.</p></div>';
    }
  }


  function updateAdminGroupSelectionCount() {
    const list = document.querySelector("#admin-group-track-list");
    const selected = list?.querySelectorAll("[data-admin-group-track]:checked").length || 0;
    const total = list?.querySelectorAll("[data-admin-group-track]").length || 0;
    setText("#admin-group-selected-count", selected + " selected · " + total + " available");
  }

  async function saveAdminAlbumGroup(form) {
    if (!isAdmin || !supabase) { toast("Admin tools are disabled in the public player."); return; }
    const movieTitle = form.querySelector('[name="movie_title"]')?.value.trim() || "";
    const artist = form.querySelector('[name="artist"]')?.value.trim() || "Various Artists";
    const artworkUrl = form.querySelector('[name="artwork_url"]')?.value.trim() || null;
    const published = !!form.querySelector('[name="published"]')?.checked;
    const chosen = [...form.querySelectorAll("[data-admin-group-track]:checked")]
      .map(input => tracks[Number(input.dataset.adminGroupTrack)]).filter(Boolean);
    if (!movieTitle) { toast("Enter a movie or album name."); return; }
    if (!chosen.length) { toast("Select at least one song."); return; }
    const rows = chosen.map(track => ({
      song_path: track.path,
      movie_title: movieTitle,
      album_title: movieTitle,
      artist,
      artwork_url: artworkUrl,
      published,
      updated_by: profile.id
    }));
    const button = document.querySelector("#admin-album-group-submit");
    if (button) { button.disabled = true; button.textContent = "SAVING ALBUM..."; }
    try {
      const result = await supabase.from("music_album_groups")
        .upsert(rows, { onConflict: "song_path" });
      if (result.error) throw result.error;
      await loadAlbumGroupMappings(tracks);
      updateCounts();
      toast(chosen.length + " songs grouped under " + movieTitle + (published ? " and published." : " as a draft."));
      if (currentView === "admin") await renderAdminRequests();
      else renderCurrentView();
    } catch (error) {
      console.error("Admin movie album publishing failed:", error);
      toast("Could not publish album. Check that supabase_music_album_groups.sql was run. " + (error.message || ""));
    } finally {
      const freshButton = document.querySelector("#admin-album-group-submit");
      if (freshButton) { freshButton.disabled = false; freshButton.textContent = "SAVE & PUBLISH ALBUM"; }
    }
  }

  async function uploadAdminSong(form) {
    if (!isAdmin) return;
    const audioFile = form.querySelector('[name="audio_file"]')?.files?.[0];
    const artworkFile = form.querySelector('[name="artwork_file"]')?.files?.[0] || null;
    const button = form.querySelector("#admin-song-upload-submit");
    const status = form.querySelector("#admin-upload-status");
    if (!audioFile) { toast("Choose an audio file first."); return; }

    const allowed = ["mp3", "wav", "flac", "m4a", "aac", "ogg", "oga", "opus"];
    const extension = audioFile.name.split(".").pop().toLowerCase();
    if (!allowed.includes(extension)) { toast("Unsupported audio format."); return; }
    if (audioFile.size > 250 * 1024 * 1024) { toast("The maximum upload size is 250 MB."); return; }
    if (artworkFile && !/^image\/(jpeg|png|webp|avif)$/i.test(artworkFile.type)) {
      toast("Album artwork must be JPG, PNG, WEBP or AVIF.");
      return;
    }

    const safeName = audioFile.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
    const unique = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
    const audioPath = "songs/" + unique + "-" + safeName;
    let artworkPath = null;
    const uploadedPaths = [];
    button.disabled = true;
    button.textContent = "UPLOADING...";
    status.textContent = "Uploading original audio file. Keep this panel open...";

    try {
      const audioUpload = await supabase.storage.from("msmi-music").upload(audioPath, audioFile, {
        cacheControl: "3600", upsert: false,
        contentType: audioFile.type || "audio/" + extension
      });
      if (audioUpload.error) throw audioUpload.error;
      uploadedPaths.push(audioPath);

      if (artworkFile) {
        artworkPath = "artwork/" + unique + "-" + artworkFile.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
        const coverUpload = await supabase.storage.from("msmi-music").upload(artworkPath, artworkFile, {
          cacheControl: "86400", upsert: false, contentType: artworkFile.type
        });
        if (coverUpload.error) throw coverUpload.error;
        uploadedPaths.push(artworkPath);
      }

      const title = form.querySelector('[name="title"]')?.value.trim() ||
        audioFile.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      const artist = form.querySelector('[name="artist"]')?.value.trim() || "Unknown Artist";
      const album = form.querySelector('[name="album"]')?.value.trim() || "MSMI Uploads";
      const inserted = await supabase.from("music_uploaded_songs").insert({
        storage_path: audioPath, artwork_path: artworkPath,
        title, artist, album, mime_type: audioFile.type || "audio/" + extension,
        file_size: audioFile.size, created_by: profile.id
      }).select("id").single();
      if (inserted.error) throw inserted.error;

      form.reset();
      toast("Song uploaded successfully. It is now available to all users.");
      await refreshLibraryInBackground(true);
      await renderAdminRequests();
    } catch (error) {
      if (uploadedPaths.length) await supabase.storage.from("msmi-music").remove(uploadedPaths);
      console.error("Admin music upload failed:", error);
      status.textContent = error.message || "Upload failed.";
      toast("Song upload failed: " + (error.message || "Unknown error"));
    } finally {
      const freshButton = document.querySelector("#admin-song-upload-submit");
      if (freshButton) { freshButton.disabled = false; freshButton.textContent = "UPLOAD SONG TO MSMI MUSIC"; }
    }
  }

  async function deleteUploadedSong(id) {
    if (!isAdmin || !id || !confirm("Delete this uploaded song for every user?")) return;
    const found = await supabase.from("music_uploaded_songs")
      .select("id, storage_path, artwork_path").eq("id", id).single();
    if (found.error || !found.data) { toast(found.error?.message || "Song not found."); return; }

    const songPath = "uploaded:" + id;
    const references = await supabase.from("music_playlist_songs").delete().eq("song_path", songPath);
    if (references.error) { toast("Could not remove playlist references: " + references.error.message); return; }

    const paths = [found.data.storage_path, found.data.artwork_path].filter(Boolean);
    const removed = await supabase.storage.from("msmi-music").remove(paths);
    if (removed.error) { toast("Storage deletion failed: " + removed.error.message); return; }

    const deleted = await supabase.from("music_uploaded_songs").delete().eq("id", id);
    if (deleted.error) { toast("Song file was removed, but its record could not be deleted: " + deleted.error.message); return; }

    tracks = tracks.filter(track => track.uploadedSongId !== id);
    updateCounts();
    if (currentView !== "admin") renderCurrentView();
    await renderAdminRequests();
    toast("Uploaded song deleted.");
  }

  async function renameCurrentPlaylist() {
    const playlist = currentPlaylist;
    if (!playlist || !(playlist.user_id === profile.id || isAdmin)) {
      toast("Only the playlist owner or admin can rename this playlist.");
      return;
    }
    const name = prompt("Enter a new playlist name:", playlist.name);
    if (!name || !name.trim() || name.trim() === playlist.name) return;
    const { data, error } = await supabase.from("music_playlists")
      .update({ name: name.trim() }).eq("id", playlist.id).select().single();
    if (error) { toast("Could not rename playlist: " + error.message); return; }
    currentPlaylist = data;
    playlists = playlists.map(item => item.id === data.id ? data : item);
    window.MSMI_CURRENT_PLAYLIST = data;
    await openPlaylist(data.id);
    toast("Playlist renamed.");
  }

  async function deleteCurrentPlaylist() {
    const playlist = currentPlaylist;
    if (!playlist || !(playlist.user_id === profile.id || isAdmin)) {
      toast("You do not have permission to delete this playlist.");
      return;
    }
    if (!confirm('Delete playlist "' + playlist.name + '" and its song list?')) return;

    const songs = await supabase.from("music_playlist_songs").delete().eq("playlist_id", playlist.id);
    if (songs.error) { toast("Could not clear playlist songs: " + songs.error.message); return; }
    const removed = await supabase.from("music_playlists").delete().eq("id", playlist.id);
    if (removed.error) { toast("Could not delete playlist: " + removed.error.message); return; }

    currentPlaylist = null;
    window.MSMI_CURRENT_PLAYLIST = null;
    window.MSMI_CURRENT_PLAYLIST_SONGS = [];
    await loadPlaylists();
    changeView("playlists");
    toast("Playlist deleted.");
  }

  async function renderAdminRequests() {
    if (!isAdmin) { toast("Admin access required."); return; }
    const container = $("#track-list");
    if (!container) return;

    const allowedTabs = ["accounts", "users", "songs", "library", "feedback", "access"];
    if (!allowedTabs.includes(currentAdminTab)) currentAdminTab = "accounts";

    container.innerHTML = `
      <div class="admin-panel-head">
        <div>
          <div class="eyebrow">ADMIN CONTROL PANEL</div>
          <h2>MSMI Music management</h2>
          <p class="admin-owner-label">Logged in as ${escapeHTML(profile.username)} · ADMIN</p>
        </div>
        <span class="admin-panel-mark">MSMI ADMIN</span>
      </div>
      <div class="admin-tabs admin-tabs-extended">
        <button class="admin-tab ${currentAdminTab === "accounts" ? "active" : ""}" data-admin-tab="accounts">Account requests</button>
        <button class="admin-tab ${currentAdminTab === "users" ? "active" : ""}" data-admin-tab="users">Users</button>
        <button class="admin-tab ${currentAdminTab === "songs" ? "active" : ""}" data-admin-tab="songs">Song requests</button>
        <button class="admin-tab ${currentAdminTab === "library" ? "active" : ""}" data-admin-tab="library">Music library</button>
        <button class="admin-tab ${currentAdminTab === "feedback" ? "active" : ""}" data-admin-tab="feedback">Feedback</button>
        <button class="admin-tab ${currentAdminTab === "access" ? "active" : ""}" data-admin-tab="access">Access code</button>
      </div>
      <div id="admin-request-content" class="admin-request-list">
        <div class="loading-state"><div class="loader"></div><p>Loading management data...</p></div>
      </div>`;

    const content = $("#admin-request-content");

    if (currentAdminTab === "library") {
      await renderAdminMusicLibrary(content);
      return;
    }

    if (currentAdminTab === "accounts") {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, role, status")
        .eq("status", "pending")
        .order("username", { ascending: true });

      if (error) {
        content.innerHTML = `<div class="admin-empty-state"><h3>Account requests unavailable</h3><p>${escapeHTML(error.message)}</p><small>Check the profiles table and admin SELECT policy in Supabase.</small></div>`;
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
      ).join("") || '<div class="admin-empty-state"><div class="admin-empty-icon">✓</div><h3>All caught up</h3><p>No pending registration requests.</p></div>';
      setText("#track-count", String(data?.length || 0));
      return;
    }

    if (currentAdminTab === "users") {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, role, status")
        .order("username", { ascending: true });

      if (error) {
        content.innerHTML = `<div class="admin-empty-state"><h3>User list unavailable</h3><p>${escapeHTML(error.message)}</p><small>Run the latest SQL migration and ensure the admin profile SELECT policy is active.</small></div>`;
        return;
      }

      content.innerHTML = `
        <div class="admin-users-summary"><strong>${(data || []).length}</strong><span>registered accounts</span><input id="admin-user-search" type="search" placeholder="Search users..."></div>
        <div class="admin-user-list">
          ${(data || []).map(user => {
            const isAdminAccount = user.role === "admin";
            const isSelf = user.id === profile.id;
            const canManage = !isAdminAccount && !isSelf && ["approved", "blocked"].includes(user.status);
            const blocked = user.status === "blocked";
            return `
              <article class="admin-user-card" data-user-search-text="${escapeHTML((user.username || "").toLowerCase())}">
                <div class="admin-user-avatar">${escapeHTML((user.username || "U").slice(0,1).toUpperCase())}</div>
                <div class="admin-user-copy">
                  <strong>${escapeHTML(user.username || "Unknown user")}</strong>
                  <small>${isAdminAccount ? "ADMIN ACCOUNT" : "MEMBER"} · ID ${escapeHTML(String(user.id).slice(0,8))}…</small>
                  <span class="admin-request-status ${escapeHTML(user.status)}">${escapeHTML(user.status)}</span>
                </div>
                <div class="admin-user-actions">
                  ${canManage
                    ? blocked
                      ? `<button class="approve-action" data-user-status="${escapeHTML(user.id)}" data-status="approved">UNBLOCK</button>`
                      : `<button class="reject-action" data-user-status="${escapeHTML(user.id)}" data-status="blocked">BLOCK</button>`
                    : `<span class="admin-user-protected">${isSelf ? "YOU" : isAdminAccount ? "PROTECTED" : "NO ACTION"}</span>`}
                </div>
              </article>`;
          }).join("")}
        </div>`;
      setText("#track-count", String(data?.length || 0));
      return;
    }

    if (currentAdminTab === "songs") {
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
            ${request.message ? `<p class="request-message"><strong>User message:</strong> ${escapeHTML(request.message)}</p>` : ""}
          </div>
          <div class="admin-request-actions">
            ${request.status === "pending" ? `
              <button class="approve-action" data-request-status="${escapeHTML(request.id)}" data-status="approved">✓ Accept</button>
              <button class="reject-action" data-request-status="${escapeHTML(request.id)}" data-status="rejected">✕ Reject</button>
            ` : ""}
            <button data-request-create="${escapeHTML(request.id)}">Create official playlist</button>
          </div>
        </article>`
      ).join("") || '<div class="admin-empty-state"><h3>No song requests</h3><p>User song requests will appear here.</p></div>';
      setText("#track-count", String(data?.length || 0));
      return;
    }

    if (currentAdminTab === "access") {
      const { data: enabled, error } = await supabase.rpc(
        "msmimusic_get_registration_code_status"
      );

      if (error) {
        content.innerHTML = `
          <div class="admin-empty-state">
            <h3>Registration code settings unavailable</h3>
            <p>${escapeHTML(error.message)}</p>
            <small>Run supabase_registration_code.sql in the Supabase SQL Editor, then refresh this panel.</small>
          </div>`;
        return;
      }

      content.innerHTML = `
        <section class="registration-code-panel">
          <div class="eyebrow">NEW MEMBER ACCESS</div>
          <h3>Common registration code</h3>
          <p>Set one shared code for new members. A valid code activates the account and signs the user in automatically when Supabase email confirmation is disabled.</p>
          <div class="registration-code-state ${enabled ? "enabled" : "disabled"}">
            <span class="registration-code-state-dot"></span>
            Common code is ${enabled ? "ENABLED" : "DISABLED"}
          </div>
          <label for="admin-registration-code">New common access code</label>
          <input
            id="admin-registration-code"
            type="password"
            minlength="8"
            maxlength="128"
            autocomplete="new-password"
            placeholder="Enter a new code (minimum 8 characters)"
          >
          <small class="registration-code-hint">For security, the saved code is stored as a SHA-256 hash and cannot be displayed again. Enter a new value to replace it.</small>
          <div class="registration-code-actions">
            <button class="approve-action" data-registration-code-action="save">SAVE / CHANGE CODE</button>
            <button class="reject-action" data-registration-code-action="disable" ${enabled ? "" : "disabled"}>DISABLE CODE</button>
          </div>
          <p class="registration-code-note">Share the current code only with people you want to allow to request an account.</p>
        </section>`;
      setText("#track-count", enabled ? "CODE ON" : "CODE OFF");
      return;
    }

    const { data, error } = await supabase
      .from("music_feedback")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      content.innerHTML = `<div class="admin-empty-state"><h3>Feedback unavailable</h3><p>${escapeHTML(error.message)}</p><small>Run the latest SQL migration to create the music_feedback table.</small></div>`;
      return;
    }

    content.innerHTML = (data || []).map(item => `
      <article class="admin-feedback-card">
        <div class="admin-feedback-head">
          <div><strong>${escapeHTML(item.subject || "User feedback")}</strong><small>From ${escapeHTML(item.username || "User")} · ${escapeHTML(item.category)}</small></div>
          <span class="admin-request-status ${escapeHTML(item.status)}">${escapeHTML(item.status)}</span>
        </div>
        <div class="admin-feedback-rating">${"★".repeat(Math.min(5,Math.max(1,Number(item.rating)||1)))}<span>/ 5</span></div>
        <p>${escapeHTML(item.message)}</p>
        <div class="admin-feedback-reply">
          <input type="text" maxlength="500" data-feedback-reply-input="${escapeHTML(item.id)}" value="${escapeHTML(item.admin_reply || "")}" placeholder="Optional reply to user">
          <button data-feedback-resolve="${escapeHTML(item.id)}">SAVE / RESOLVE</button>
        </div>
      </article>`
    ).join("") || '<div class="admin-empty-state"><h3>No feedback yet</h3><p>User feedback will appear here.</p></div>';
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

  async function updateManagedUserStatus(id, status) {
    if (!isAdmin || id === profile.id || !["approved", "blocked"].includes(status)) return;
    const { data, error } = await supabase.rpc("msmimusic_set_account_status", {
      p_user_id: id,
      p_status: status
    });

    if (error) {
      console.error(error);
      toast("Could not update user. Run the latest admin SQL migration: " + error.message);
      return;
    }
    if (data !== true) {
      toast("User status was not changed. Refresh the list.");
      return;
    }
    toast(status === "blocked" ? "User blocked. They will be denied on their next request." : "User unblocked.");
    await renderAdminRequests();
  }

  async function handleRegistrationCodeAction(action) {
    if (!isAdmin) return;

    const input = $("#admin-registration-code");
    let value = "";

    if (action === "save") {
      value = input?.value.trim() || "";
      if (value.length < 8 || value.length > 128) {
        toast("The common access code must be 8–128 characters.");
        input?.focus();
        return;
      }
    } else if (action !== "disable") {
      return;
    }

    const { data, error } = await supabase.rpc(
      "msmimusic_set_registration_code",
      { p_code: value }
    );

    if (error) {
      console.error("Registration code update failed:", error);
      toast("Could not update the common code. Check the registration-code SQL migration: " + error.message);
      return;
    }

    if (data !== true) {
      toast("The common access code was not updated.");
      return;
    }

    toast(action === "disable"
      ? "Common registration code disabled. Existing members can still log in."
      : "Common registration code saved. The previous code is no longer valid.");
    await renderAdminRequests();
  }

  async function resolveFeedback(id) {
    if (!isAdmin) return;
    const input = document.querySelector(`[data-feedback-reply-input="${CSS.escape(id)}"]`);
    const adminReply = input?.value.trim() || "";
    const { error } = await supabase
      .from("music_feedback")
      .update({ status: "resolved", admin_reply: adminReply })
      .eq("id", id);

    if (error) { toast("Could not save feedback reply: " + error.message); return; }
    toast("Feedback updated.");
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
    if (!container) return;
    const albums = getAlbums();
    const loadingNote = metadataReadTotal > metadataReadCount
      ? `<div class="album-loading-note">Album details are loading in the background · ${metadataReadCount}/${metadataReadTotal}</div>`
      : "";

    container.classList.toggle("album-layout-list", albumLayout === "list");
    container.classList.toggle("album-layout-compact", albumLayout === "compact");
    container.innerHTML = `
      <div class="collection-view-toolbar">
        <span>${albums.length} albums</span>
        <div class="view-mode-switch" role="group" aria-label="Album display mode">
          <button type="button" data-album-layout="grid" class="${albumLayout === "grid" ? "active" : ""}">▦ Grid</button>
          <button type="button" data-album-layout="list" class="${albumLayout === "list" ? "active" : ""}">☷ List</button>
          <button type="button" data-album-layout="compact" class="${albumLayout === "compact" ? "active" : ""}">⊞ Compact</button>
        </div>
      </div>
      ${loadingNote}
      <div class="msmi-collection-grid">
        ${albums.map((album, i) => {
          const offlineCount = album.tracks.filter(track => offlineDownloadedPaths.has(track.path)).length;
          const downloadingCount = album.tracks.filter(track => downloadingTracks.has(track.path)).length;
          const albumSpeed = album.tracks.reduce((sum, track) =>
            sum + (downloadProgress.get(track.path)?.speedBps || 0), 0);
          let offlineLabel = !offlineStatusReady
            ? "CHECKING DEVICE"
            : downloadingCount
              ? `DOWNLOADING ${offlineCount + downloadingCount}/${album.tracks.length} · ${albumSpeed > 0 ? formatDownloadSpeed(albumSpeed) : "STARTING"}`
              : offlineCount === album.tracks.length
                ? `✓ OFFLINE READY · ${offlineCount}/${album.tracks.length}`
                : `OFFLINE ${offlineCount}/${album.tracks.length}`;
          const offlineClass = offlineCount === album.tracks.length && offlineStatusReady
            ? "is-offline"
            : downloadingCount ? "is-downloading" : "";
          const albumPlaying = !audio.paused && album.tracks.some(track => track.path === tracks[currentIndex]?.path);
          return `
            <button class="msmi-collection-card album-image-card" data-album-index="${i}">
              <div class="album-square-stage">
                ${album.art
                  ? `<img class="album-cover-image" src="${album.art}" alt="${escapeHTML(album.name)} album cover" loading="lazy" decoding="async">`
                  : `<div class="album-cover-fallback"><span>♫</span><small>${escapeHTML(album.name)}</small></div>`}
                ${albumPlaying ? '<span class="album-playing-indicator">NOW PLAYING</span>' : ""}
              </div>
              <strong>${escapeHTML(album.name)}</strong>
              <span class="album-featured-song">${escapeHTML(album.tracks[0]?.name || "Song title unavailable")}</span>
              <span>${escapeHTML(album.artist)}</span>
              <span class="album-offline-status ${offlineClass}">${escapeHTML(offlineLabel)}</span>
              <small>${album.tracks.length} SONGS · ${escapeHTML(album.year)}</small>
            </button>
          `;
        }).join("")}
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

  function recentStorageKey() {
    return "msmi-recent-songs:" + (profile.id || profile.username || "guest");
  }

  function rememberRecentTrack(track) {
    if (!track?.path) return;
    recentSongPaths = [track.path, ...recentSongPaths.filter(path => path !== track.path)].slice(0, 24);
    try { localStorage.setItem(recentStorageKey(), JSON.stringify(recentSongPaths)); } catch {}
  }

  function loadRecentTracks() {
    try {
      const saved = JSON.parse(localStorage.getItem(recentStorageKey()) || "[]");
      recentSongPaths = Array.isArray(saved) ? saved.filter(path => typeof path === "string") : [];
    } catch { recentSongPaths = []; }
    return recentSongPaths.map(path => tracks.find(track => track.path === path)).filter(Boolean);
  }

  function discoverTrackCard(track, label = "PLAY") {
    const index = tracks.indexOf(track);
    return `<button class="discover-track-card" data-play-index="${index}" type="button">
      <span class="discover-track-art">${track.art ? `<img src="${track.art}" alt="" loading="lazy" decoding="async">` : "♫"}
        <i>▶</i></span><span class="discover-track-meta"><strong>${escapeHTML(track.name)}</strong><small>${escapeHTML(track.artist || "Unknown Artist")}</small>${offlineStatusMarkup(track)}</span>
      </button>`;
  }

  function recentlyAddedTrackCard(track, albumList = getAlbums()) {
    const albumIndex = albumList.findIndex(album =>
      album.name === (track.album || "Unknown Album") &&
      album.artist === (track.artist || "Unknown Artist")
    );
    const album = albumIndex >= 0 ? albumList[albumIndex] : null;
    const songIndex = tracks.indexOf(track);
    return `<button class="discover-track-card recently-added-song-card" data-open-song-album="${albumIndex}" data-fallback-play="${songIndex}" type="button">
      <span class="discover-track-art">${track.art ? `<img src="${track.art}" alt="" loading="lazy" decoding="async">` : "♫"}<i>↗</i></span>
      <span class="discover-track-meta"><strong>${escapeHTML(track.name)}</strong><small>${escapeHTML(track.artist || "Unknown Artist")}</small><small class="recent-song-album">${escapeHTML(track.album || "Unknown Album")} · ${album ? album.tracks.length : 1} songs</small>${offlineStatusMarkup(track)}</span>
    </button>`;
  }

  function syncDiscoverPlaybackState() {
    const track = tracks[currentIndex];
    const playing = !!track && !audio.paused;
    const albums = getAlbums();
    document.querySelectorAll(".discover-album-card[data-album-index]").forEach(card => {
      const index = Number(card.dataset.albumIndex);
      const album = albums[index];
      const active = !!playing && !!album?.tracks.some(item => item.path === track.path);
      card.classList.toggle("is-playing", active);
      let indicator = card.querySelector(".album-card-playing");
      if (active && !indicator) {
        indicator = document.createElement("i");
        indicator.className = "album-card-playing";
        indicator.textContent = "NOW PLAYING";
        card.querySelector(".discover-album-art")?.appendChild(indicator);
      } else if (!active && indicator) {
        indicator.remove();
      }
    });

    document.querySelectorAll(".discover-song-row[data-track-index]").forEach(row => {
      const active = playing && Number(row.dataset.trackIndex) === currentIndex;
      row.classList.toggle("is-playing", !!active);
    });
    document.querySelectorAll(".track-row[data-row]").forEach(row => {
      row.classList.toggle("playing", Number(row.dataset.row) === currentIndex && playing);
    });
  }

  function setTopStagePlaying(isPlaying) {
    const stage = $("#msmi-now-playing-stage");
    if (stage) {
      stage.classList.toggle("is-playing", !!isPlaying);
      stage.classList.remove("has-audio-analysis");
    }
    const disc = $("#stage-vinyl");
    if (disc) disc.classList.toggle("is-spinning", !!isPlaying);
    syncDiscoverPlaybackState();
    if (isPlaying) startTopVisualizer();
    else stopTopVisualizer();
  }

  function buildTopSpectrum() {
    const host = $("#msmi-spectrum");
    if (!host || host.childElementCount) return;
    const count = 56;
    for (let i = 0; i < count; i++) {
      const peakA = Math.max(0, 1 - Math.abs(i - 20) / 9);
      const peakB = Math.max(0, 1 - Math.abs(i - 47) / 6);
      const wave = 0.12 + Math.max(peakA, peakB) * 0.82 +
        (Math.sin(i * 0.91) + 1) * 0.055;
      const bar = document.createElement("span");
      bar.className = "spectrum-bar";
      bar.style.setProperty("--bar-peak", Math.min(1, wave).toFixed(2));
      bar.style.setProperty("--bar-delay", (-((i * 37) % 900)) + "ms");
      host.appendChild(bar);
    }
  }

  function startTopVisualizer() {
    // When WebAudio is unavailable, the CSS spectrum animation is enough;
    // avoid running an idle animation loop on lower-powered devices.
    if (!audioAnalyser || visualizerFrame || !$("#msmi-spectrum")) return;
    const stage = $("#msmi-now-playing-stage");
    if (stage && !stage.classList.contains("is-playing")) stage.classList.add("is-playing");
    const bars = [...document.querySelectorAll("#msmi-spectrum .spectrum-bar")];
    if (!bars.length) return;

    const samples = audioAnalyser ? new Uint8Array(audioAnalyser.frequencyBinCount) : null;
    const tick = timestamp => {
      if (document.hidden || audio.paused || !stage?.isConnected) {
        visualizerFrame = 0;
        return;
      }
      if (timestamp - lastVisualizerFrameAt >= 48) {
        lastVisualizerFrameAt = timestamp;
        if (audioAnalyser && samples) {
          audioAnalyser.getByteFrequencyData(samples);
          const length = samples.length;
          bars.forEach((bar, index) => {
            const bin = Math.min(length - 1, Math.floor((index / bars.length) * length * 0.82));
            const energy = samples[bin] / 255;
            const smooth = 0.10 + Math.pow(energy, 0.78) * 0.95;
            bar.style.transform = "scaleY(" + Math.min(1.18, smooth).toFixed(3) + ")";
          });
        }
      }
      visualizerFrame = requestAnimationFrame(tick);
    };
    visualizerFrame = requestAnimationFrame(tick);
  }

  function stopTopVisualizer() {
    if (visualizerFrame) cancelAnimationFrame(visualizerFrame);
    visualizerFrame = 0;
    document.querySelectorAll("#msmi-spectrum .spectrum-bar").forEach(bar => {
      bar.style.transform = "";
    });
  }

  function renderDiscover() {
    const container = $("#track-list");
    if (!container) return;

    const albums = getAlbums();
    const mode = discoverLayout === "songs" ? "songs" : "albums";
    const modeButtons =
      '<div class="discover-view-switch" role="group" aria-label="Discover view">' +
        '<button type="button" data-discover-layout="albums" class="' + (mode === "albums" ? "active" : "") + '">▦ ALBUM VIEW</button>' +
        '<button type="button" data-discover-layout="songs" class="' + (mode === "songs" ? "active" : "") + '">☷ SONG LIST</button>' +
      '</div>';

    const albumCards = albums.map((album, index) => {
      const saved = album.tracks.filter(track => offlineDownloadedPaths.has(track.path)).length;
      const playing = !audio.paused && album.tracks.some(track => track.path === tracks[currentIndex]?.path);
      const artwork = album.art
        ? '<img src="' + escapeHTML(album.art) + '" alt="" loading="lazy" decoding="async">'
        : '<span class="discover-album-fallback">♫</span>';
      const previews = album.tracks.map(track =>
        '<span class="album-song-preview">' + escapeHTML(track.name || filenameTitle(track.filename)) + '</span>'
      ).join("");
      return '<button class="discover-album-card album-first-card" data-album-index="' + index + '" type="button">' +
        '<span class="discover-album-art">' + artwork +
        (playing ? '<i class="album-card-playing">NOW PLAYING</i>' : '') + '</span>' +
        '<strong>' + escapeHTML(album.name) + '</strong>' +
        '<small class="discover-album-song-title">' + escapeHTML(album.tracks.length + " songs") + '</small>' +
        '<small>' + escapeHTML(album.artist || "Various Artists") + '</small>' +
        '<span class="album-song-previews">' + previews + '</span>' +
        '<span class="album-card-meta">OFFLINE ' + saved + '/' + album.tracks.length +
        ' · TAP TO PLAY ALBUM</span></button>';
    }).join("");

    const songList = (() => {
      let list = [...tracks];
      if (discoverSort === "saved") list = list.filter(track => offlineDownloadedPaths.has(track.path));
      else if (discoverSort === "not-saved") list = list.filter(track => !offlineDownloadedPaths.has(track.path));
      if (discoverSort === "title-asc") {
        list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      } else if (discoverSort === "added-asc") {
        list.sort((a, b) => Number(a.addedAt || 0) - Number(b.addedAt || 0));
      } else {
        list.sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0) ||
          (a.name || "").localeCompare(b.name || ""));
      }
      return list.map(track => {
        const index = tracks.indexOf(track);
        return '<div class="discover-song-row" data-track-index="' + index + '">' +
          '<button type="button" class="discover-song-play" data-play-index="' + index + '">' +
          '<span class="discover-song-thumb">' +
          (track.art ? '<img src="' + escapeHTML(track.art) + '" alt="" loading="lazy">' : '♫') + '</span>' +
          '<span class="discover-song-copy"><strong>' + escapeHTML(track.name || filenameTitle(track.filename)) + '</strong>' +
          '<small>' + escapeHTML(track.movieTitle || track.album || "Unknown Movie / Album") + ' · ' +
          escapeHTML(track.artist || "Unknown Artist") + '</small></span></button>' +
          '<span class="discover-song-state">' + offlineStatusMarkup(track) + '</span>' +
          '<button type="button" class="discover-save-inline" data-save-track="' + index + '" ' +
          'aria-label="Save ' + escapeHTML(track.name) + ' offline">⇩</button></div>';
      }).join("");
    })();

    container.classList.remove("discover-list-view");
    container.classList.add("discover-album-first");
    container.innerHTML =
      '<div class="discover-mode-row"><span class="discover-mode-caption">' +
      tracks.length + ' SONGS · ' + albums.length + ' ALBUMS / MOVIES</span>' + modeButtons + '</div>' +
      (mode === "albums"
        ? '<section class="discover-section all-albums-section">' +
          '<div class="discover-section-heading"><div><span class="eyebrow">BROWSE BY MOVIE / ALBUM</span>' +
          '<h2>All Albums</h2></div><span>' + albums.length + ' collections</span></div>' +
          (albums.length
            ? '<div class="discover-album-grid album-first-grid">' + albumCards + '</div>'
            : '<div class="empty-state"><h3>No albums found</h3><p>Your music library is still being indexed.</p></div>') +
          '</section>'
        : '<section class="discover-section discover-all-songs">' +
          '<div class="discover-section-heading"><div><span class="eyebrow">EVERY TRACK</span><h2>All Songs</h2></div>' +
          '<select id="discover-song-filter" class="discover-song-filter" aria-label="Sort and filter songs">' +
          '<option value="added-desc"' + (discoverSort === "added-desc" ? " selected" : "") + '>Recently added</option>' +
          '<option value="added-asc"' + (discoverSort === "added-asc" ? " selected" : "") + '>Oldest first</option>' +
          '<option value="title-asc"' + (discoverSort === "title-asc" ? " selected" : "") + '>Title A–Z</option>' +
          '<option value="saved"' + (discoverSort === "saved" ? " selected" : "") + '>Saved offline</option>' +
          '<option value="not-saved"' + (discoverSort === "not-saved" ? " selected" : "") + '>Not saved offline</option></select></div>' +
          '<div class="discover-song-list">' +
          (songList || '<div class="empty-state"><h3>No songs match</h3><p>Change the sort or filter to see more music.</p></div>') +
          '</div></section>');

    setText("#track-count", String(tracks.length));
    syncDiscoverPlaybackState();
  }

  function renderAlbumDetail(album) {
    if (!album) return;
    renderTracks(album.tracks);
    const container = $("#track-list");
    if (!container) return;
    const saved = album.tracks.filter(track => offlineDownloadedPaths.has(track.path)).length;
    const intro = document.createElement("section");
    intro.className = "album-detail-intro";
    const artwork = album.art
      ? '<img src="' + escapeHTML(album.art) + '" alt="" loading="lazy" decoding="async">'
      : '<span>♫</span>';
    intro.innerHTML =
      '<button type="button" class="detail-back-button" data-back-view aria-label="Go back">← BACK</button>' +
      '<div class="album-detail-cover">' + artwork + '</div>' +
      '<div class="album-detail-copy"><span class="eyebrow">MOVIE / ALBUM</span><h2>' + escapeHTML(album.name) + '</h2>' +
      '<p>' + escapeHTML(album.artist || 'Various Artists') + ' · ' + album.tracks.length + ' songs</p>' +
      '<small>OFFLINE SAVED · ' + saved + '/' + album.tracks.length + '</small>' +
      '<div class="album-detail-actions"><button type="button" class="primary-button" data-play-album>▶ PLAY ALBUM</button>' +
      '<button type="button" class="text-button" data-shuffle-album>⤨ SHUFFLE</button></div></div>';
    container.insertBefore(intro, container.firstChild);
  }

  function renderArtistDetail(artist) {
    if (!artist) return;
    renderTracks(artist.tracks);
    const container = $("#track-list");
    if (!container) return;
    const intro = document.createElement("section");
    intro.className = "album-detail-intro artist-detail-intro";
    intro.innerHTML = '<button type="button" class="detail-back-button" data-back-view aria-label="Go back">← BACK</button>' +
      '<div class="album-detail-copy"><span class="eyebrow">ARTIST</span><h2>' + escapeHTML(artist.name) + '</h2><p>' + artist.tracks.length + ' songs</p></div>';
    container.insertBefore(intro, container.firstChild);
  }

  function renderCurrentView() {
    if (currentView === "all") return renderDiscover();
    if (currentView === "all-music") {
      let list = [...tracks];
      if (activeFilter === "mp3") list = list.filter(t => t.format === "MP3");
      else if (activeFilter === "lossless") list = list.filter(t => ["FLAC", "WAV"].includes(t.format));
      return renderTracks(list);
    }
    if (currentView === "albums") return renderAlbums();
    if (currentView === "artists") return renderArtists();

    if (currentView === "playlists" || currentView === "community") {
      return renderPlaylistView(currentView);
    }

    if (currentView === "admin") return renderAdminRequests();
    if (currentView === "request") return renderSongRequestView();
    if (currentView === "feedback") return renderFeedbackView();

    if (currentView === "favorites") {
      return renderTracks(tracks.filter(t => favorites.has(t.id)));
    }

    if (currentView === "album-detail" && currentAlbum) {
      return renderAlbumDetail(currentAlbum);
    }

    if (currentView === "artist-detail" && currentArtist) {
      return renderArtistDetail(currentArtist);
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

  function changeView(view, remember = true) {
    if (remember && currentView !== view && currentView !== "search") viewHistory.push(currentView);
    currentView = view;
    $("#library-section")?.classList.toggle("all-music-view", view === "all-music");
    currentAlbum = null;
    currentArtist = null;
    currentPlaylist = null;

    const titles = {
      all: "Discover",
      "all-music": "All Music",
      favorites: "Favorites",
      albums: "Albums",
      artists: "Artists",
      playlists: "My Playlists",
      community: "Shared Playlists",
      admin: "Admin Requests",
      request: "Request a Song",
      feedback: "Feedback & Support"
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
    scanLibrary(true);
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

      if (target.closest("#skip-loading")) {
        hideLoading();
        setText("#connection-status", "MUSIC READY · ALBUM DETAILS LOADING");
        toast("Library opened. Album names and covers will continue loading in the background.");
        return;
      }

      if (target.closest("#offline-options")) { await showOfflineOptions(); return; }
      if (target.closest("#multi-select-toggle")) {
        multiSelectMode = !multiSelectMode;
        if (!multiSelectMode) selectedTracks.clear();
        updateSelectionToolbar(); renderCurrentView(); return;
      }
      if (target.closest("#create-selected-playlist")) { await createPlaylistFromSelected(); return; }
      if (target.closest("#select-all-tracks")) { selectAllTracks(); return; }
      if (target.closest("#select-random-tracks")) { selectRandomTracks(10); return; }
      if (target.closest("#clear-selected-tracks")) { clearSelectedTracks(); return; }
      if (target.closest("#play-selected-tracks")) { playSelectedTracks(); return; }
      const selectedBox = target.closest("[data-select-track]");
      if (selectedBox) {
        const index = Number(selectedBox.dataset.selectTrack);
        if (selectedBox.checked) selectedTracks.add(index); else selectedTracks.delete(index);
        updateSelectionToolbar(); return;
      }
      if (target.closest("[data-offline-all]")) { closeModal(); await downloadTracksOffline(tracks, "all songs"); return; }
      if (target.closest("[data-offline-selected]")) {
        const list = [...selectedTracks].map(i => tracks[i]).filter(Boolean);
        closeModal(); await downloadTracksOffline(list, "selected songs"); return;
      }
      if (target.closest("[data-offline-my-playlists]")) { await chooseOfflinePlaylist(); return; }
      if (target.closest("[data-offline-clear]")) { await clearOfflineSongs(); return; }
      const downloadPlaylist = target.closest("[data-download-playlist]");
      if (downloadPlaylist) {
        const playlist = playlists.find(p => String(p.id) === downloadPlaylist.dataset.downloadPlaylist);
        if (!playlist) return;
        const { data, error } = await supabase.from("music_playlist_songs").select("song_path").eq("playlist_id", playlist.id);
        if (error) { toast(error.message); return; }
        const list = (data || []).map(song => tracks.find(t => t.path === song.song_path)).filter(Boolean);
        closeModal(); await downloadTracksOffline(list, playlist.name); return;
      }
      if (target.closest("[data-download-current-playlist]")) {
        const songs = window.MSMI_CURRENT_PLAYLIST_SONGS || [];
        const list = songs.map(song => tracks.find(t => t.path === song.song_path)).filter(Boolean);
        await downloadTracksOffline(list, currentPlaylist?.name || "playlist"); return;
      }

      if (target.closest("[data-close-modal]")) {
        closeModal();
        return;
      }

      const registrationCodeAction = target.closest("[data-registration-code-action]");
      if (registrationCodeAction && isAdmin) {
        await handleRegistrationCodeAction(registrationCodeAction.dataset.registrationCodeAction);
        return;
      }

      if (target.closest("[data-admin-group-select-all]")) {
        document.querySelectorAll("#admin-group-track-list [data-admin-group-track]").forEach(input => {
          if (!input.closest(".hidden")) input.checked = true;
        });
        updateAdminGroupSelectionCount();
        return;
      }
      if (target.closest("[data-admin-group-clear]")) {
        document.querySelectorAll("#admin-group-track-list [data-admin-group-track]").forEach(input => { input.checked = false; });
        updateAdminGroupSelectionCount();
        return;
      }
      if (target.closest("[data-admin-group-track]")) updateAdminGroupSelectionCount();

      const adminTab = target.closest("[data-admin-tab]");
      if (adminTab && isAdmin) {
        const tab = adminTab.dataset.adminTab;
        currentAdminTab = ["accounts", "users", "songs", "library", "feedback", "access"].includes(tab) ? tab : "accounts";
        await renderAdminRequests();
        return;
      }

      if (target.closest("[data-add-to-open-playlist]")) {
        showPlaylistSongPicker();
        return;
      }
      const pickerCheck = target.closest("[data-playlist-picker-select]");
      if (pickerCheck) {
        const index = Number(pickerCheck.dataset.playlistPickerSelect);
        if (pickerCheck.checked) playlistPickerSelected.add(index);
        else playlistPickerSelected.delete(index);
        const addSelected = $("#add-selected-playlist-songs");
        if (addSelected) { addSelected.disabled = playlistPickerSelected.size === 0; addSelected.textContent = `＋ ADD SELECTED (${playlistPickerSelected.size})`; }
        setText("#playlist-picker-count", `${document.querySelectorAll("[data-playlist-picker-select]").length} songs · ${playlistPickerSelected.size} selected`);
        return;
      }
      if (target.closest("[data-add-selected-playlist-songs]")) {
        await addSelectedSongsToPlaylist();
        return;
      }

      if (target.closest("[data-rename-current-playlist]")) {
        await renameCurrentPlaylist();
        return;
      }
      if (target.closest("[data-rename-current-playlist]")) {
        await renameCurrentPlaylist();
        return;
      }
      if (target.closest("[data-delete-current-playlist]")) {
        await deleteCurrentPlaylist();
        return;
      }

      const deleteUploaded = target.closest("[data-delete-uploaded-song]");
      if (deleteUploaded && isAdmin) {
        await deleteUploadedSong(deleteUploaded.dataset.deleteUploadedSong);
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
            setPlaybackQueue(songs.map(song =>
              tracks.findIndex(track => track.path === song.song_path)
            ).filter(i => i >= 0), { type: "playlist", id: currentPlaylist.id, name: currentPlaylist.name });
          }
          await playTrack(index);
        } else {
          toast("This song is not in the current library. Refresh the library.");
        }
        return;
      }

      const play = target.closest("[data-play]");
      if (play) {
        const index = Number(play.dataset.play);
        prepareQueueForTrack(index);
        await playTrack(index);
        return;
      }

      const favorite = target.closest("[data-favorite]");
      if (favorite) {
        toggleFavorite(Number(favorite.dataset.favorite));
        return;
      }

      const menu = target.closest("[data-song-menu]");
      if (menu) { songOptions(Number(menu.dataset.songMenu)); return; }
      const playNext = target.closest("[data-play-next]");
      if (playNext) { const index = Number(playNext.dataset.playNext); closeModal(); addTrackToQueue(index, true); return; }
      const addQueue = target.closest("[data-add-queue]");
      if (addQueue) { const index = Number(addQueue.dataset.addQueue); closeModal(); addTrackToQueue(index, false); return; }
      const openSongCollection = target.closest("[data-open-song-source]");
      if (openSongCollection) { const index = Number(openSongCollection.dataset.openSongSource); closeModal(); await openSongSource(index); return; }
      const removeQueue = target.closest("[data-queue-remove]");
      if (removeQueue) { removeQueuedTrack(Number(removeQueue.dataset.queueRemove)); return; }

      const trackRow = target.closest(".track-row");
      if (trackRow && !target.closest("button, a, input")) {
        const index = Number(trackRow.dataset.row);
        prepareQueueForTrack(index);
        await playTrack(index);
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

      const smartPlaylist = target.closest("[data-open-smart-playlist]");
      if (smartPlaylist?.dataset.openSmartPlaylist === "recently-added") { openRecentlyAddedPlaylist(); return; }
      if (target.closest("[data-play-recently-added]")) {
        const queue = activeQueue || [];
        if (queue.length) await playTrack(queue[0]); else toast("No recently added songs are available yet.");
        return;
      }

      const open = target.closest("[data-open-playlist]");
      if (open) {
        await openPlaylist(open.dataset.openPlaylist);
        return;
      }

      const discoverLayoutButton = target.closest("[data-discover-layout]");
      if (discoverLayoutButton) {
        discoverLayout = discoverLayoutButton.dataset.discoverLayout === "songs" ? "songs" : "albums";
        try { localStorage.setItem("msmi-discover-layout", discoverLayout); } catch {}
        renderDiscover();
        return;
      }
      const albumLayoutButton = target.closest("[data-album-layout]");
      if (albumLayoutButton) {
        const mode = albumLayoutButton.dataset.albumLayout;
        albumLayout = ["grid", "list", "compact"].includes(mode) ? mode : "grid";
        renderAlbums();
        return;
      }
      const backButton = target.closest("[data-back-view]");
      if (backButton) {
        const previous = viewHistory.pop() || "all";
        changeView(previous, false);
        return;
      }
      const discoverView = target.closest("[data-discover-view]");
      if (discoverView) { changeView(discoverView.dataset.discoverView); return; }

      const saveTrack = target.closest("[data-save-track]");
      if (saveTrack) {
        const track = tracks[Number(saveTrack.dataset.saveTrack)];
        if (track) {
          await downloadTracksOffline([track], track.name || "song");
          renderCurrentView();
        }
        return;
      }
      if (target.closest("[data-play-album]")) {
        const indexes = (currentAlbum?.tracks || []).map(track => tracks.indexOf(track)).filter(index => index >= 0);
        if (indexes.length) {
          setPlaybackQueue(indexes, { type: "album", name: currentAlbum.name, artist: currentAlbum.artist });
          await playTrack(indexes[0]);
        }
        return;
      }
      if (target.closest("[data-shuffle-album]")) {
        const indexes = (currentAlbum?.tracks || []).map(track => tracks.indexOf(track)).filter(index => index >= 0);
        for (let i = indexes.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
        }
        if (indexes.length) {
          setPlaybackQueue(indexes, { type: "album", name: currentAlbum.name, artist: currentAlbum.artist });
          await playTrack(indexes[0]);
        }
        return;
      }

      const recentAlbumCard = target.closest("[data-open-song-album]");
      if (recentAlbumCard) {
        const albumIndex = Number(recentAlbumCard.dataset.openSongAlbum);
        const albums = getAlbums();
        if (Number.isInteger(albumIndex) && albumIndex >= 0 && albums[albumIndex]) {
          viewHistory.push(currentView);
          currentAlbum = albums[albumIndex];
          currentView = "album-detail";
          setPlaybackQueue(currentAlbum.tracks.map(track => tracks.indexOf(track)).filter(i => i >= 0),
            { type: "album", name: currentAlbum.name, artist: currentAlbum.artist });
          setText("#view-title", currentAlbum.name);
          renderAlbumDetail(currentAlbum);
        } else {
          await playTrack(Number(recentAlbumCard.dataset.fallbackPlay));
        }
        return;
      }

      const discoverPlay = target.closest("[data-play-index]");
      if (discoverPlay) { const index = Number(discoverPlay.dataset.playIndex); prepareQueueForTrack(index); await playTrack(index); return; }

      const albumButton = target.closest("[data-album-index]");
      if (albumButton) {
        const album = getAlbums()[Number(albumButton.dataset.albumIndex)];
        if (!album?.tracks?.length) { toast("No playable songs in this album yet."); return; }
        const indexes = album.tracks.map(track => tracks.indexOf(track)).filter(i => i >= 0);
        if (!indexes.length) return;
        setPlaybackQueue(indexes, { type: "album", name: album.name, artist: album.artist });
        await playTrack(indexes[0]);
        return;
      }

      const artistButton = target.closest("[data-artist-index]");
      if (artistButton) {
        viewHistory.push(currentView);
        currentArtist = getArtists()[Number(artistButton.dataset.artistIndex)];
        currentView = "artist-detail";
        setPlaybackQueue(currentArtist.tracks.map(track => tracks.indexOf(track)).filter(i => i >= 0),
          { type: "artist", name: currentArtist.name });
        setText("#view-title", currentArtist.name);
        renderArtistDetail(currentArtist);
        return;
      }

      const accountStatus = target.closest("[data-account-status]");
      if (accountStatus && isAdmin) {
        await updateAccountRequest(accountStatus.dataset.accountStatus, accountStatus.dataset.status);
        return;
      }

      const userStatus = target.closest("[data-user-status]");
      if (userStatus && isAdmin) {
        await updateManagedUserStatus(userStatus.dataset.userStatus, userStatus.dataset.status);
        return;
      }

      const feedbackResolve = target.closest("[data-feedback-resolve]");
      if (feedbackResolve && isAdmin) {
        await resolveFeedback(feedbackResolve.dataset.feedbackResolve);
        return;
      }

      if (target.closest("[data-open-song-request]")) {
        sendSongRequest(null);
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
          target.closest("#empty-refresh")) {
        setText("#connection-status", "SYNCING MUSIC LIBRARY");
        refreshLibraryInBackground(true);
      }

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
      if (target.closest("#expanded-playlist-playall")) {
        const queue = queueIndexes();
        if (queue.length) await playTrack(queue[0]);
        return;
      }
      const playlistSong = target.closest("[data-expanded-playlist-song]");
      if (playlistSong) { await playTrack(Number(playlistSong.dataset.expandedPlaylistSong)); return; }
      if (target.closest("#expanded-open-source")) { if (currentIndex >= 0) await openSongSource(currentIndex); return; }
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
      if (queueSong) { playTrack(Number(queueSong.dataset.queueIndex)); return; }
    });

    document.addEventListener("input", event => {
      if (event.target?.id === "discover-song-filter") {
        discoverSort = event.target.value;
        renderDiscover();
        return;
      }
      if (event.target?.id === "admin-album-group-search") {
        const term = event.target.value.trim().toLowerCase();
        document.querySelectorAll("[data-admin-group-row]").forEach(row => {
          row.classList.toggle("hidden", !row.dataset.search.includes(term));
        });
      }
      if (event.target?.id === "playlist-song-search") renderPlaylistSongPicker(event.target.value);
      if (event.target?.id === "admin-user-search") {
        const term = event.target.value.trim().toLowerCase();
        document.querySelectorAll(".admin-user-card").forEach(card => {
          card.classList.toggle("hidden", !card.dataset.userSearchText.includes(term));
        });
      }
    });

    document.addEventListener("submit", async event => {
      const form = event.target;
      if (form.id === "song-request-form") {
        event.preventDefault();
        await submitSongRequestForm(form);
      } else if (form.id === "music-feedback-form") {
        event.preventDefault();
        await submitFeedbackForm(form);
      } else if (form.id === "admin-song-upload-form" && isAdmin) {
        event.preventDefault();
        await uploadAdminSong(form);
      } else if (form.id === "admin-album-group-form" && isAdmin) {
        event.preventDefault();
        await saveAdminAlbumGroup(form);
      }
    });

    const queueList = $("#expanded-queue-list");
    if (queueList) {
      queueList.addEventListener("dragstart", event => {
        const item = event.target.closest("[data-queue-item]");
        if (!item) return;
        queuePointerStart = Number(item.dataset.queuePosition);
        item.classList.add("is-dragging");
        if (event.dataTransfer) { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(queuePointerStart)); }
      });
      queueList.addEventListener("dragover", event => { if (event.target.closest("[data-queue-item]")) event.preventDefault(); });
      queueList.addEventListener("drop", event => {
        const item = event.target.closest("[data-queue-item]");
        if (!item || queuePointerStart === null) return;
        event.preventDefault(); moveQueuePosition(queuePointerStart, Number(item.dataset.queuePosition)); queuePointerStart = null;
      });
      queueList.addEventListener("dragend", () => {
        queuePointerStart = null;
        queueList.querySelectorAll(".is-dragging").forEach(item => item.classList.remove("is-dragging"));
      });
      queueList.addEventListener("pointerdown", event => {
        const handle = event.target.closest(".queue-drag-handle");
        if (!handle || event.pointerType !== "touch") return;
        const item = handle.closest("[data-queue-item]");
        if (!item) return;
        queuePointerStart = Number(item.dataset.queuePosition);
        handle.setPointerCapture?.(event.pointerId);
      });
      queueList.addEventListener("pointerup", event => {
        if (queuePointerStart === null || event.pointerType !== "touch") return;
        const from = queuePointerStart; queuePointerStart = null;
        const targetItem = document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-queue-item]");
        if (targetItem) moveQueuePosition(from, Number(targetItem.dataset.queuePosition));
      });
      queueList.addEventListener("pointercancel", () => { queuePointerStart = null; });
    }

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

    $("#audio-preset")?.addEventListener("change", event => {
      ensureAudioProcessing();
      setAudioPreset(event.target.value, true);
      resumeAudioProcessing();
    });

    $("#search")?.addEventListener("input", event => {
      const query = normalizeLibrarySearch(event.target.value);
      if (!query) {
        currentView = "all";
        setText("#view-title", "Discover");
        renderCurrentView();
        return;
      }

      currentView = "search";
      const terms = query.split(" ").filter(Boolean);
      const results = tracks.filter(track => {
        const searchable = normalizeLibrarySearch([
          track.name, track.filename, track.path, track.artist,
          track.album, track.movieTitle, track.year, track.genre
        ].join(" "));
        const words = searchable.split(" ").filter(Boolean);

        return terms.every(term =>
          searchable.includes(term) ||
          words.some(word => word.startsWith(term)) ||
          (term.length >= 5 && words.some(word => lyricsNameSimilarity(word, term) >= 0.82))
        );
      });

      renderTracks(results);
      setText("#view-title", query ? "Search · " + results.length : "Discover");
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

    installMediaSessionActions();
    audio.addEventListener("waiting", () => showLoading("Buffering your music..."));
    audio.addEventListener("playing", hideLoading);
    audio.addEventListener("canplay", hideLoading);
    audio.addEventListener("play", () => {
      updatePlayButton();
      updateNowPlayingDetails();
      setTopStagePlaying(true);
      syncAndroidMediaSession();
    });
    audio.addEventListener("pause", () => {
      updatePlayButton();
      $("#now-disc")?.classList.remove("disc-playing");
      $("#expanded-art-wrap")?.classList.remove("is-spinning");
      setTopStagePlaying(false);
      syncAndroidMediaSession();
      savePlaybackState(true);
    });

    audio.addEventListener("loadedmetadata", () => {
      setText("#duration", formatTime(audio.duration));
      setText("#detail-duration", formatTime(audio.duration));
      setText("#expanded-duration", formatTime(audio.duration));
    });

    audio.addEventListener("seeked", updateSynchronizedLyric);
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
      updateSynchronizedLyric();
      if (IS_ANDROID_APP && Date.now() - lastAndroidMediaSyncAt >= 3000) {
        lastAndroidMediaSyncAt = Date.now();
        syncAndroidMediaSession();
      }
      savePlaybackState(false);
    });

    audio.addEventListener("ended", () => {
      setTopStagePlaying(false);
      savePlaybackState(true);
      nextTrack();
    });
    window.addEventListener("beforeunload", () => savePlaybackState(true));

    audio.addEventListener("error", () => {
      const code = audio.error?.code;
      console.error("Audio element error", {
        code,
        message: audio.error?.message,
        source: audio.currentSrc
      });

      // If the Android CDN stream fails after play() has already returned,
      // retry the same song once from GitHub Raw.
      const track = tracks[currentIndex];
      if (track && !offlineObjectURLs.has(track.path) &&
          !track.streamFallbackRetried) {
        track.streamFallbackRetried = true;
        const fallbackURL = audio.currentSrc.includes("cdn.jsdelivr.net")
          ? githubRawFileURL(track)
          : cdnFileURL(track);
        if (fallbackURL && fallbackURL !== audio.currentSrc) {
          track.streamFallbackRetried = true;
          audio.pause();
          audio.src = fallbackURL;
          audio.load();
          audio.play().then(() => {
            updatePlayButton();
            toast("Switched to the backup music server.");
          }).catch(error => {
            console.warn("Backup stream also failed:", error);
            toast("Song could not be streamed. Check your internet connection.");
          });
          return;
        }
      }

      const message = code === 2
        ? "Song network error. Check the internet connection."
        : code === 3
          ? "Song decoding failed. Try another track."
          : code === 4
            ? "This song format is not supported by this device."
            : "Song playback failed. Please try again.";
      toast(message);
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

    loadFavorites();
    try {
      // Always start with the unaltered source stream. Equalizer presets can
      // still be selected manually later, but an old setting cannot reduce
      // the default fidelity of a fresh listening session.
      audioPreset = "studio";
      localStorage.setItem("msmi-audio-preset", "studio");
      discoverLayout = localStorage.getItem("msmi-discover-layout") === "songs" ? "songs" : "albums";
    } catch { audioPreset = "original"; discoverLayout = "albums"; }
    audio.preload = "metadata";
    audio.setAttribute("playsinline", "");
    audio.crossOrigin = "anonymous";
    buildTopSpectrum();
    installUI();
    updateSelectionToolbar();
    setAudioPreset(audioPreset);
    bindEvents();
    applyResponsiveMode();
    window.addEventListener("resize", applyResponsiveMode, { passive: true });
    window.addEventListener("orientationchange", applyResponsiveMode, { passive: true });

    // Keep idle browsing light; the selected track switches to auto preload.
    audio.preload = "metadata";
    audio.volume = Number($("#volume")?.value ?? 0.8);
    buildTopSpectrum();

    refreshOfflineStatus().then(() => {
      if (tracks.length) renderCurrentView();
    });

    setText("#connection-status", navigator.onLine ? "CONNECTED" : "OFFLINE MODE · LOCAL MUSIC");
    window.addEventListener("online", () => setText("#connection-status", "CONNECTED"));
    window.addEventListener("offline", () => setText("#connection-status", "OFFLINE MODE · LOCAL MUSIC"));

    scanLibrary().finally(() => refreshLibraryInBackground(true));
    startBackgroundLibraryRefresh();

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
