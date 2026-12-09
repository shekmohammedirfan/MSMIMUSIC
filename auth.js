
(() => {
  "use strict";

  const config = window.MSMI_CONFIG || {};
  const supabase = window.supabase.createClient(
    config.supabaseUrl,
    config.supabaseKey
  );

  // Hide the music player until authentication succeeds.
  document.querySelector(".app-shell")?.classList.add("hidden");
  document.querySelector(".player-bar")?.classList.add("hidden");
  document.querySelector("#audio-player")?.classList.add("hidden");
  document.querySelector("#settings-modal")?.classList.add("hidden");
  document.querySelector("#toast")?.classList.add("hidden");

  let mode = "login";
  let appStarted = false;

  const authHTML = `
    <main class="auth-screen">
      <div class="music-background">
        <div class="music-orb orb-one"></div>
        <div class="music-orb orb-two"></div>
        <div class="music-bars">
          ${Array.from({length: 45}, () => "<i></i>").join("")}
        </div>
      </div>

      <section class="auth-layout">
        <div class="auth-brand">
          <div class="auth-logo">M</div>
          <h1>MSMI <span>MUSIC</span></h1>
          <div class="auth-tagline">YOUR SOUND. YOUR WORLD.</div>

          <div class="auth-headline">
            <p>FEEL EVERY</p>
            <h2>BEAT<span>.</span></h2>
            <div class="auth-wave">♫  ♪  ♫  ♪  ♫</div>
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
          <p id="auth-subtitle">Sign in to continue to your music.</p>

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

            <div id="auth-confirm-wrap" class="auth-confirm-wrap">
              <label for="auth-confirm">CONFIRM PASSWORD</label>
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

          <div id="auth-message" class="auth-message" role="status"></div>

          <div class="auth-switch">
            <span id="auth-switch-text">Don't have an account?</span>
            <button id="auth-switch" type="button">Create account</button>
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

  function message(text, type = "") {
    const el = $("auth-message");
    el.textContent = text;
    el.className = "auth-message " + type;
  }

  function renderMode() {
    const register = mode === "register";

    $("auth-title").textContent =
      register ? "Create account" : "Welcome back";

    $("auth-subtitle").textContent = register
      ? "Request access to the MSMI MUSIC experience."
      : "Sign in to continue to your music.";

    $("auth-submit").innerHTML = register
      ? 'REQUEST ACCESS <span>→</span>'
      : 'SIGN IN <span>→</span>';

    $("auth-confirm-wrap").style.display =
      register ? "block" : "none";

    $("auth-switch-text").textContent = register
      ? "Already have an account?"
      : "Don't have an account?";

    $("auth-switch").textContent = register
      ? "Sign in"
      : "Create account";

    $("auth-password").autocomplete =
      register ? "new-password" : "current-password";

    $("auth-confirm").required = register;
    $("auth-password").value = "";
    $("auth-confirm").value = "";
    message("");
  }

  $("auth-switch").addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    renderMode();
  });

  function usernameEmail(username) {
    return username.toLowerCase() + "@users.msmi.invalid";
  }

  function startMusicPlayer() {
    if (appStarted) return;
    appStarted = true;

    document.querySelector(".auth-screen")?.remove();

    document.querySelector(".app-shell")?.classList.remove("hidden");
    document.querySelector(".player-bar")?.classList.remove("hidden");
    document.querySelector("#audio-player")?.classList.remove("hidden");

    const script = document.createElement("script");
    script.src = "app.js";
    script.onload = () => console.log("MSMI MUSIC player started.");
    script.onerror = () => {
      alert("Unable to load the music player. Please refresh.");
    };
    document.body.appendChild(script);
  }

  $("auth-form").addEventListener("submit", async event => {
    event.preventDefault();

    const username = $("auth-username").value.trim();
    const password = $("auth-password").value;
    const confirm = $("auth-confirm").value;

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      message("Use 3–24 letters, numbers or underscores.", "error");
      return;
    }

    if (password.length < 8) {
      message("Password must contain at least 8 characters.", "error");
      return;
    }

    if (mode === "register" && password !== confirm) {
      message("Passwords do not match.", "error");
      return;
    }

    const button = $("auth-submit");
    button.disabled = true;
    button.textContent = "PLEASE WAIT...";

    try {
      const email = usernameEmail(username);

      if (mode === "register") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { username: username.toLowerCase() }
          }
        });

        if (error) throw error;

        if (!data.user) {
          throw new Error("Registration could not be completed.");
        }

        if (data.session) {
          await supabase.auth.signOut();
        }

        message(
          "Registration submitted! Your account is waiting for admin approval.",
          "success"
        );

        $("auth-password").value = "";
        $("auth-confirm").value = "";
        return;
      }

      const { data, error } =
        await supabase.auth.signInWithPassword({
          email,
          password
        });

      if (error) throw error;

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("username, role, status")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      if (!profile) {
        await supabase.auth.signOut();
        throw new Error("Your user profile was not found. Contact the admin.");
      }

      if (profile.status !== "approved") {
        await supabase.auth.signOut();

        if (profile.status === "rejected") {
          throw new Error("Your access request was rejected by the admin.");
        }

        throw new Error("Your account is pending admin approval.");
      }

      sessionStorage.setItem("msmi-username", profile.username);
      sessionStorage.setItem("msmi-role", profile.role);

      startMusicPlayer();

    } catch (error) {
      console.error("MSMI authentication error:", error);
      message(error.message || "Something went wrong. Please try again.", "error");
    } finally {
      button.disabled = false;
      renderButton();
    }
  });

  function renderButton() {
    $("auth-submit").innerHTML = mode === "register"
      ? 'REQUEST ACCESS <span>→</span>'
      : 'SIGN IN <span>→</span>';
  }

  renderMode();
})();
