
/* ==========================================================
   MSMI MUSIC — AUTHENTICATION SYSTEM
   Username + Password
   Supabase Authentication
   Admin Approval
   User Session + Profile Integration
========================================================== */

(() => {
  "use strict";

  // Prevent duplicate initialization.
  if (window.MSMI_AUTH_STARTED) return;
  window.MSMI_AUTH_STARTED = true;

  /* ========================================================
     CONFIGURATION
  ======================================================== */

  const config = window.MSMI_CONFIG || {};

  function launchVerifiedOfflineSession(cachedProfile) {
    // Local offline mode is for previously approved users and downloaded music only.
    window.MSMI_SUPABASE = null;
    window.MSMI_PROFILE = {
      id: cachedProfile.id,
      username: cachedProfile.username,
      // Admin privileges require a live server-side approval check.
      role: "user",
      status: "approved"
    };
    document.querySelector(".app-shell")?.classList.remove("hidden");
    document.querySelector(".player-bar")?.classList.remove("hidden");
    document.querySelector("#audio-player")?.classList.remove("hidden");
    const script = document.createElement("script");
    script.src = "app.js";
    script.dataset.msmiPlayer = "true";
    script.onload = () => console.info("MSMI MUSIC opened using its last verified local profile.");
    script.onerror = () => console.error("Offline player files are not available on this device.");
    document.body.appendChild(script);
  }

  let cachedOfflineProfile = null;
  try { cachedOfflineProfile = JSON.parse(localStorage.getItem("msmi-last-approved-profile") || "null"); } catch {}

  if (!window.supabase || !window.supabase.createClient || !config.supabaseUrl || !config.supabaseKey) {
    if (!navigator.onLine && cachedOfflineProfile?.id && cachedOfflineProfile?.username &&
        cachedOfflineProfile?.status === "approved") {
      launchVerifiedOfflineSession(cachedOfflineProfile);
      return;
    }
    console.error("Supabase authentication service is unavailable.");
    alert("MSMI MUSIC sign-in needs an internet connection. Previously verified offline access is available after your first successful login.");
    return;
  }

  const supabase = window.supabase.createClient(
    config.supabaseUrl,
    config.supabaseKey
  );

  // Make the Supabase client available to the player.
  window.MSMI_SUPABASE = supabase;

  let mode = "login";
  let appStarted = false;

  /* ========================================================
     HIDE PLAYER UNTIL APPROVED LOGIN
  ======================================================== */

  document.querySelector(".app-shell")?.classList.add("hidden");
  document.querySelector(".player-bar")?.classList.add("hidden");
  document.querySelector("#audio-player")?.classList.add("hidden");
  document.querySelector("#settings-modal")?.classList.add("hidden");
  document.querySelector("#toast")?.classList.add("hidden");

  /* ========================================================
     LOGIN PAGE
  ======================================================== */

  const authHTML = `
    <main class="auth-screen">

      <div class="music-background">
        <div class="music-orb orb-one"></div>
        <div class="music-orb orb-two"></div>

        <div class="music-bars">
          ${Array.from(
            { length: 45 },
            () => "<i></i>"
          ).join("")}
        </div>
      </div>

      <section class="auth-layout">

        <div class="auth-brand">

          <img class="auth-logo" src="/msmi-logo.svg" alt="MSMIMUSIC logo" width="59" height="59">

          <h1>MSMI <span>MUSIC</span></h1>

          <div class="auth-tagline">
            YOUR SOUND. YOUR WORLD.
          </div>

          <div class="auth-headline">
            <p>FEEL EVERY</p>

            <h2>BEAT<span>.</span></h2>

            <div class="auth-wave">
              ♫ ♪ ♫ ♪ ♫
            </div>

            <p class="auth-description">
              Your music. Your collection. Your world.
              Sign in and experience music differently.
            </p>
          </div>

        </div>

        <div class="auth-card">

          <div class="auth-card-top">
            <span class="auth-small-logo">♫</span>
            <span>MSMI MUSIC ACCESS</span>
          </div>

          <h2 id="auth-title">Welcome back</h2>

          <p id="auth-subtitle">
            Sign in to continue to your music.
          </p>

          <form id="auth-form">

            <label for="auth-username">USERNAME</label>

            <input
              id="auth-username"
              type="text"
              placeholder="Enter your username"
              autocomplete="username"
              minlength="3"
              maxlength="24"
              required
            >

            <label for="auth-password">PASSWORD</label>

            <input
              id="auth-password"
              type="password"
              placeholder="Enter your password"
              autocomplete="current-password"
              minlength="8"
              required
            >

            <div id="auth-access-code-wrap" class="auth-access-code-wrap">
              <label for="auth-access-code">COMMON ACCESS CODE</label>
              <input
                id="auth-access-code"
                type="password"
                placeholder="Enter the code supplied by admin"
                autocomplete="one-time-code"
                minlength="8"
                maxlength="128"
              >
              <small>Required only when requesting a new account.</small>
            </div>

            <div
              id="auth-confirm-wrap"
              class="auth-confirm-wrap"
            >

              <label for="auth-confirm">
                CONFIRM PASSWORD
              </label>

              <input
                id="auth-confirm"
                type="password"
                placeholder="Enter password again"
                autocomplete="new-password"
              >

            </div>

            <button id="auth-submit" type="submit">
              SIGN IN <span>→</span>
            </button>

          </form>

          <div
            id="auth-message"
            class="auth-message"
            role="status"
          ></div>

          <div class="auth-switch">

            <span id="auth-switch-text">
              Don't have an account?
            </span>

            <button id="auth-switch" type="button">
              Create account
            </button>

          </div>

          <div class="auth-app-download">
            <button class="auth-download-button" type="button" data-msmi-app-download>
              <span aria-hidden="true">⇩</span> DOWNLOAD MSMIMUSIC APP
            </button>
            <small data-app-download-status aria-live="polite">Android app installer · GitHub APP folder</small>
          </div>

          <div class="auth-security">
            <span>●</span> SECURE ACCOUNT ACCESS
          </div>

        </div>

      </section>

    </main>
  `;

  document.body.insertAdjacentHTML("beforeend", authHTML);

  const $ = id => document.getElementById(id);

  /* ========================================================
     MESSAGE SYSTEM
  ======================================================== */

  function message(text, type = "") {
    const el = $("auth-message");

    if (!el) return;

    el.textContent = text;
    el.className = "auth-message " + type;
  }

  /* ========================================================
     USERNAME TO SUPABASE EMAIL
  ======================================================== */

  function usernameEmail(username) {
    return username.toLowerCase() + "@users.msmi.invalid";
  }

  /* ========================================================
     LOGIN / REGISTER INTERFACE
  ======================================================== */

  function renderMode() {
    const register = mode === "register";

    $("auth-title").textContent = register
      ? "Create account"
      : "Welcome back";

    $("auth-subtitle").textContent = register
      ? "Request access to the MSMI MUSIC experience."
      : "Sign in to continue to your music.";

    $("auth-submit").innerHTML = register
      ? 'REQUEST ACCESS <span>→</span>'
      : 'SIGN IN <span>→</span>';

    $("auth-confirm-wrap").style.display =
      register ? "block" : "none";

    $("auth-access-code-wrap").style.display =
      register ? "block" : "none";
    $("auth-access-code").required = register;

    $("auth-switch-text").textContent = register
      ? "Already have an account?"
      : "Don't have an account?";

    $("auth-switch").textContent = register
      ? "Sign in"
      : "Create account";

    $("auth-password").autocomplete = register
      ? "new-password"
      : "current-password";

    $("auth-confirm").required = register;

    $("auth-password").value = "";
    $("auth-confirm").value = "";
    $("auth-access-code").value = "";

    message("");
  }

  $("auth-switch").addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    renderMode();
  });

  /* ========================================================
     PROFILE LOADING
  ======================================================== */

  async function getApprovedProfile(userId) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, role, status")
      .eq("id", userId)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error(
        "Your user profile was not found. Contact the admin."
      );
    }

    if (data.status !== "approved") {
      if (data.status === "rejected") {
        throw new Error("Your access request was rejected by the admin.");
      }
      if (data.status === "blocked") {
        throw new Error("Your account has been blocked by the admin. Contact support.");
      }
      throw new Error("Your account is pending admin approval.");
    }

    return data;
  }

  /* ========================================================
     SAVE AUTHENTICATED USER SESSION
  ======================================================== */

  function saveUserSession(user, userProfile) {
    // Store the actual authenticated Supabase user.
    window.MSMI_SUPABASE = supabase;

    // These values are used by app.js.
    window.MSMI_PROFILE = {
      id: user.id,
      username: userProfile.username,
      role: userProfile.role,
      status: userProfile.status
    };

    // Preserve existing session storage.
    sessionStorage.setItem(
      "msmi-username",
      userProfile.username
    );

    sessionStorage.setItem(
      "msmi-role",
      userProfile.role
    );

    sessionStorage.setItem(
      "msmi-user-id",
      user.id
    );

    try {
      localStorage.setItem("msmi-last-approved-profile", JSON.stringify({
        id: user.id, username: userProfile.username, role: userProfile.role,
        status: userProfile.status, verifiedAt: Date.now()
      }));
    } catch {}

    console.log("MSMI MUSIC authenticated:", {
      username: userProfile.username,
      role: userProfile.role,
      status: userProfile.status
    });
  }

  /* ========================================================
     START MUSIC PLAYER
  ======================================================== */

  function startMusicPlayer() {
    if (appStarted) return;

    if (!window.MSMI_SUPABASE || !window.MSMI_PROFILE) {
      console.error("Authenticated session is missing.");
      message(
        "Unable to initialize your account. Please sign in again.",
        "error"
      );
      return;
    }

    appStarted = true;

    // Remove login screen.
    document.querySelector(".auth-screen")?.remove();

    // Show music interface.
    document.querySelector(".app-shell")?.classList.remove("hidden");
    document.querySelector(".player-bar")?.classList.remove("hidden");
    document.querySelector("#audio-player")?.classList.remove("hidden");

    // Load player script only once.
    if (
      document.querySelector(
        'script[data-msmi-player="true"]'
      )
    ) {
      return;
    }

    const script = document.createElement("script");

    script.src = "app.js";
    script.dataset.msmiPlayer = "true";

    script.onload = () => {
      console.log("MSMI MUSIC player loaded successfully.");
    };

    script.onerror = () => {
      console.error("Could not load app.js.");

      alert(
        "Unable to load MSMI MUSIC player. Please refresh."
      );
    };

    document.body.appendChild(script);
  }

  /* ========================================================
     REGISTRATION
  ======================================================== */

  async function registerUser(username, password, accessCode) {
    // Verify the shared code through a server-side Supabase RPC.
    // The common code is never embedded in public JavaScript or stored client-side.
    const { data: codeIsValid, error: codeError } = await supabase.rpc(
      "msmimusic_validate_registration_code",
      { p_code: accessCode }
    );

    if (codeError) {
      throw new Error(
        codeError.message ||
        "Registration code verification is unavailable. Ask the admin to run the registration-code SQL migration."
      );
    }

    if (codeIsValid !== true) {
      throw new Error("The common access code is incorrect or disabled. Contact the MSMI MUSIC admin.");
    }

    const email = usernameEmail(username);

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          username: username.toLowerCase()
        }
      }
    });

    if (error) throw error;

    if (!data.user) {
      throw new Error(
        "Registration could not be completed."
      );
    }

    // Instant activation requires Supabase Email Confirmations to be disabled.
    // With a session, the server validates the same common code again and
    // approves this account before the player is opened.
    if (!data.session) {
      message(
        "Account created, but automatic login is waiting for email confirmation. Ask the admin to disable Email Confirmations in Supabase Authentication settings to enable instant common-code login.",
        "error"
      );
      return;
    }

    const { data: activated, error: activationError } = await supabase.rpc(
      "msmimusic_activate_registration_code",
      { p_code: accessCode }
    );

    if (activationError || activated !== true) {
      await supabase.auth.signOut();
      throw new Error(
        activationError?.message ||
        "The common code could not activate this account. Ask the admin to run supabase_music_management.sql."
      );
    }

    const userProfile = await getApprovedProfile(data.user.id);
    saveUserSession(data.user, userProfile);
    startMusicPlayer();

    $("auth-password").value = "";
    $("auth-confirm").value = "";
    $("auth-access-code").value = "";
  }

  /* ========================================================
     LOGIN
  ======================================================== */

  async function loginUser(username, password) {
    const email = usernameEmail(username);

    const { data, error } =
      await supabase.auth.signInWithPassword({
        email,
        password
      });

    if (error) throw error;

    if (!data.user) {
      throw new Error("Unable to authenticate your account.");
    }

    try {
      // Check approval using the authenticated user ID.
      const userProfile = await getApprovedProfile(data.user.id);

      // Store session variables before loading app.js.
      saveUserSession(data.user, userProfile);

      // Start music player.
      startMusicPlayer();

    } catch (error) {
      // Sign out if the account is not approved.
      await supabase.auth.signOut();
      throw error;
    }
  }

  /* ========================================================
     FORM SUBMISSION
  ======================================================== */

  $("auth-form").addEventListener(
    "submit",
    async event => {
      event.preventDefault();

      const username = $("auth-username").value.trim();
      const password = $("auth-password").value;
      const confirm = $("auth-confirm").value;
      const accessCode = $("auth-access-code").value.trim();

      // Username validation.
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
        message(
          "Use 3–24 letters, numbers or underscores.",
          "error"
        );
        return;
      }

      // Password validation.
      if (password.length < 8) {
        message(
          "Password must contain at least 8 characters.",
          "error"
        );
        return;
      }

      // Common code is required for new account requests only.
      if (mode === "register" && accessCode.length < 8) {
        message("Enter the current common access code supplied by the admin.", "error");
        return;
      }

      // Registration confirmation.
      if (mode === "register" && password !== confirm) {
        message(
          "Passwords do not match.",
          "error"
        );
        return;
      }

      const button = $("auth-submit");

      button.disabled = true;
      button.textContent = "PLEASE WAIT...";

      try {
        if (mode === "register") {
          await registerUser(username, password, accessCode);
        } else {
          await loginUser(username, password);
        }

      } catch (error) {
        console.error(
          "MSMI authentication error:",
          error
        );

        message(
          error.message ||
          "Something went wrong. Please try again.",
          "error"
        );

      } finally {
        button.disabled = false;

        if (!appStarted) {
          renderButton();
        }
      }
    }
  );

  /* ========================================================
     BUTTON TEXT
  ======================================================== */

  function renderButton() {
    $("auth-submit").innerHTML =
      mode === "register"
        ? 'REQUEST ACCESS <span>→</span>'
        : 'SIGN IN <span>→</span>';
  }

  /* ========================================================
     SESSION RESTORE + SIGN OUT
  ======================================================== */

  window.MSMI_LOGOUT = async function () {
    const playerAudio = document.querySelector("#audio-player");
    if (playerAudio) {
      playerAudio.pause();
      playerAudio.removeAttribute("src");
    }
    const { error } = await supabase.auth.signOut();
    if (error) throw error;

    ["msmi-username", "msmi-role", "msmi-user-id"].forEach(key =>
      sessionStorage.removeItem(key)
    );
    localStorage.removeItem("msmi-last-approved-profile");
    window.MSMI_PROFILE = null;
    window.location.replace(window.location.pathname);
  };

  async function restoreExistingSession() {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.warn("Could not restore Supabase session:", error);
      return;
    }

    const user = data?.session?.user;
    if (!user) {
      if (!navigator.onLine && cachedOfflineProfile?.id &&
          cachedOfflineProfile?.status === "approved") {
        launchVerifiedOfflineSession(cachedOfflineProfile);
      } else if (navigator.onLine) {
        localStorage.removeItem("msmi-last-approved-profile");
      }
      return;
    }

    try {
      let userProfile;
      if (!navigator.onLine) {
        const cached = JSON.parse(localStorage.getItem("msmi-last-approved-profile") || "null");
        if (!cached || cached.id !== user.id || cached.status !== "approved") {
          throw new Error("Connect to the internet once to verify this account before offline listening.");
        }
        userProfile = cached;
      } else {
        userProfile = await getApprovedProfile(user.id);
      }
      saveUserSession(user, userProfile);
      startMusicPlayer();
    } catch (restoreError) {
      console.warn("Saved session is no longer approved:", restoreError);
      await supabase.auth.signOut();
      localStorage.removeItem("msmi-last-approved-profile");
      message(
        restoreError.message || "Your session is no longer approved. Contact the admin.",
        "error"
      );
    }
  }

  /* ========================================================
     INITIALIZE
  ======================================================== */

  renderMode();
  restoreExistingSession();

  console.log("MSMI MUSIC authentication initialized.");



})();
