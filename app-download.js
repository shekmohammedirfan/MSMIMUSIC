(() => {
  "use strict";

  const config = window.MSMI_CONFIG || {};
  const owner = config.owner || "shekmohammedirfan";
  const repo = config.repo || "MSMIMUSIC";
  const branch = config.branch || "main";
  let downloading = false;

  function updateStatus(message) {
    document.querySelectorAll("[data-app-download-status]").forEach(node => {
      node.textContent = message;
    });
  }

  function updateButtons(disabled, label) {
    document.querySelectorAll("[data-msmi-app-download]").forEach(button => {
      if (!button.dataset.defaultLabel) {
        button.dataset.defaultLabel = button.textContent.trim();
      }
      button.disabled = disabled;
      button.textContent = disabled ? label : button.dataset.defaultLabel;
    });
  }

  async function downloadAndroidApp() {
    if (downloading) return;
    downloading = true;
    updateButtons(true, "CHECKING APP...");
    updateStatus("Checking the GitHub APP folder for the Android installer...");

    try {
      const endpoint =
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/APP?ref=${encodeURIComponent(branch)}`;

      const response = await fetch(endpoint, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store"
      });

      if (response.status === 404) {
        updateStatus("The APP folder or APK is not available yet. Upload the MSMIMUSIC .apk file into APP/ on GitHub.");
        return;
      }
      if (!response.ok) {
        throw new Error(response.status === 403
          ? "GitHub API rate limit reached. Please try again later."
          : `GitHub returned HTTP ${response.status}.`);
      }

      const entries = await response.json();
      const apkFiles = (Array.isArray(entries) ? entries : [])
        .filter(entry => entry.type === "file" && /\.apk$/i.test(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (!apkFiles.length) {
        updateStatus("No APK uploaded yet. Add your Android installer (for example MSMIMUSIC.apk) inside the GitHub APP/ folder.");
        return;
      }

      const selected =
        apkFiles.find(file => /^msmimusic(?:[-_].*)?\.apk$/i.test(file.name)) ||
        apkFiles.find(file => /universal/i.test(file.name)) ||
        apkFiles[0];

      const downloadUrl = selected.download_url ||
        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/APP/${encodeURIComponent(selected.name)}`;

      updateStatus(`Starting download: ${selected.name}`);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = selected.name;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      console.error("MSMIMUSIC app download failed:", error);
      updateStatus(error.message || "Could not check for the Android app. Please try again.");
    } finally {
      downloading = false;
      updateButtons(false, "");
    }
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-msmi-app-download]");
    if (!button) return;
    event.preventDefault();
    downloadAndroidApp();
  });
})();
