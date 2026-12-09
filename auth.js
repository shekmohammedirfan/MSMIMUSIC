
(() => {
  "use strict";

  const config = window.MSMI_CONFIG;

  if (!config?.supabaseUrl || !config?.supabaseKey) {
    document.body.innerHTML = "<h2>Supabase configuration missing. Check config.js.</h2>";
    return;
  }

  const supabase = window.supabase.createClient(
    config.supabaseUrl,
    config.supabaseKey
  );

  let appLoaded = false;

  const style = document.createElement("style");
  style.textContent = `
    body:not(.msmi-authenticated) .app-shell,
    body:not(.msmi-authenticated) .player-bar,
    body:not(.msmi-authenticated) #audio-player,
    body:not(.msmi-authenticated) #settings-modal {
      display: none !important;
    }

    #msmi-auth {
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background:
        radial-gradient(circle at 80% 20%, #5a260b55, transparent 35%),
        #090909;
      color: #fff;
      font-family: "DM Sans", sans-serif;
    }

    .auth-card {
      width: min(430px, 100%);
      padding: 36px;
      background: #141414;
      border: 1px solid #ff790055;
      border-radius: 20px;
      box-shadow: 0 20px 80px #000;
    }

    .auth-logo {
      text-align: center;
      font: 800 27px Outfit, sans-serif;
      margin-bottom: 8px;
    }

    .auth-logo span { color: #ff7900; }

    .auth-subtitle {
      text-align: center;
      color: #888;
      font-size: 12px;
      margin-bottom: 30px;
    }

    .auth-tabs {
      display: flex;
      gap: 8px;
      margin-bottom: 24px;
    }

    .auth-tabs button {
      flex: 1;
      padding: 12px;
      border: 1px solid #333;
      border-radius: 8px;
      background: #1b1b1b;
      color: #aaa;
      cursor: pointer;
    }

    .auth-tabs button.active {
      color: #ff9b35;
      border-color: #ff7900;
      background: #ff790015;
    }

    .auth-field { margin-bottom: 17px; }

    .auth-field label {
      display: block;
      color: #aaa;
      font-size: 11px;
      margin-bottom: 8px;
    }

    .auth-field input {
      width: 100%;
      padding: 14px;
      border-radius: 8px;
      border: 1px solid #333;
      background: #0c0c0c;
      color: white;
      outline: none;
    }

    .auth-field input:focus {
      border-color: #ff7900;
    }

    #auth-submit {
      width: 100%;
      padding: 15px;
      border: 0;
      border-radius: 8px;
      background: linear-gradient(110deg,#ffad42,#ff6900);
      color: #160c04;
      font-weight: 900;
      cursor: pointer;
      margin-top: 8px;
    }

    #auth-submit:disabled {
      opacity: .5;
      cursor: wait;
    }

    #auth-message {
      min-height: 38px;
      margin-top: 18px;
      text-align: center;
      color: #ffad42;
      font-size: 12px;
      line-height: 1.6;
    }

    #msmi-user-bar {
      position: fixed;
      z-index: 50;
      right: 20px;
      top: 15px;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 9px 13px;
      background: #171717;
      border: 1px solid #ff790044;
      border-radius: 10px;
      color: white;
      font-size: 12px;
    }

    #msmi-logout {
      border: 0;
      border-radius: 6px;
      padding: 7px 10px;
      background: #ff7900;
      color: #111;
      cursor: pointer;
      font-weight: bold;
    }
  `;
  document.head.appendChild(style);

  const auth = document.createElement("section");
  auth.id = "msmi-auth";
  auth.innerHTML = `
    <div class="auth-card">
      <div class="auth-logo">MSMI <span>MUSIC</span></div>
      <div class="auth-subtitle">YOUR SOUND. YOUR WORLD.</div>

      <div class="auth-tabs">
        <button id="login-tab" class="active" type="button">LOGIN</button>
        <button id="register-tab" type="button">REGISTER</button>
      </div>

      <form id="auth-form">
        <div class="auth-field">
          <label for="auth-username">USERNAME</label>
          <input id="auth-username" required
            minlength="3" maxlength="24"
            autocomplete="username"
            placeholder="Enter your username">
        </div>

        <div class="auth-field">
          <label for="auth-password">PASSWORD</label>
          <input id="auth-password" type="password"
            required minlength="8"
            autocomplete="current-password"
            placeholder="Enter your password">
        </div>

        <div class="auth-field" id="confirm-field" hidden>
          <label for="auth-confirm">CONFIRM PASSWORD</label>
          <input id="auth-confirm" type="password"
            minlength="8" autocomplete="new-password"
            placeholder="Confirm your password">
        </div>

        <button id="auth-submit" type="submit">LOGIN TO MUSIC</button>
      </form>

      <div id="auth-message" role="status"></div>
    </div>
  `;

  document.body.prepend(auth);

  let mode = "login";

  const $ = id => document.getElementById(id);

  function message(text, isError = false) {
    $("auth-message").textContent = text;
    $("auth-message").style.color = isError ? "#ff7777" : "#ffad42";
  }

  function setMode(nextMode) {
    mode = nextMode;

    $("login-tab").classList.toggle("active", mode === "login");
    $("register-tab").classList.toggle("active", mode === "register");

    $("confirm-field").hidden = mode !== "register";
    $("auth-confirm").required = mode === "register";

    $("auth-password").autocomplete =
      mode === "login" ? "current-password" : "new-password";

    $("auth-submit").textContent =
      mode === "login" ? "LOGIN TO MUSIC" : "CREATE ACCOUNT";

    message("");
  }

  $("login-tab").addEventListener("click", () => setMode("login"));
  $("register-tab").addEventListener("click", () => setMode("register"));

  function usernameEmail(username) {
    return `${username.toLowerCase()}@users.msmi.invalid`;
  }

  async function loadMusicPlayer() {
    if (appLoaded) return;
    appLoaded = true;

    document.body.classList.add("msmi-authenticated");
    auth.remove();

    const userBar = document.createElement("div");
    userBar.id = "msmi-user-bar";
    userBar.innerHTML = `
      <span id="msmi-signed-in-name"></span>
      <button id="msmi-logout" type="button">LOGOUT</button>
    `;
    document.body.appendChild(userBar);

    const { data } = await supabase.auth.getUser();
    $("msmi-signed-in-name").textContent =
      data.user?.user_metadata?.username || "User";

    $("msmi-logout").addEventListener("click", async () => {
      await supabase.auth.signOut();
      location.reload();
    });

    const script = document.createElement("script");
    script.src = "app.js";
    script.onerror = () => {
      alert("Unable to load the music player. Please refresh.");
    };
    document.body.appendChild(script);
  }

  async function checkProfileAndEnter() {
    const { data: userData, error: userError } =
      await supabase.auth.getUser();

    if (userError || !userData.user) {
      message("Please log in to continue.", true);
      return;
    }

    const { data: profile, error } = await supabase
      .from("profiles")
      .select("username, role, status")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (error || !profile) {
      await supabase.auth.signOut();
      message(
        "Your profile could not be verified. Check the profiles table and RLS policies.",
        true
      );
      return;
    }

    if (profile.status !== "approved") {
      await supabase.auth.signOut();

      if (profile.status === "rejected") {
        message("Your registration was rejected by the administrator.", true);
      } else {
        message("Your account is waiting for administrator approval.");
      }
      return;
    }

    await loadMusicPlayer();
  }

  $("auth-form").addEventListener("submit", async event => {
    event.preventDefault();

    const button = $("auth-submit");
    const username = $("auth-username").value.trim();
    const password = $("auth-password").value;
    const confirm = $("auth-confirm").value;

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      message("Username must contain 3–24 letters, numbers or underscores.", true);
      return;
    }

    if (password.length < 8) {
      message("Password must contain at least 8 characters.", true);
      return;
    }

    if (mode === "register" && password !== confirm) {
      message("Passwords do not match.", true);
      return;
    }

    button.disabled = true;
    message(mode === "login" ? "Checking your account..." : "Creating your account...");

    try {
      if (mode === "register") {
        const { data, error } = await supabase.auth.signUp({
          email: usernameEmail(username),
          password,
          options: {
            data: { username: username.toLowerCase() }
          }
        });

        if (error) throw error;

        if (!data.session) {
          message(
            "Account created. Email confirmation must be disabled in Supabase before username-only login can work."
          );
          return;
        }

        await checkProfileAndEnter();
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: usernameEmail(username),
          password
        });

        if (error) throw error;

        await checkProfileAndEnter();
      }
    } catch (error) {
      message(error.message || "Authentication failed.", true);
    } finally {
      button.disabled = false;
    }
  });

  async function restoreSession() {
    const { data, error } = await supabase.auth.getSession();

    if (!error && data.session) {
      await checkProfileAndEnter();
    }
  }

  restoreSession();
})();
