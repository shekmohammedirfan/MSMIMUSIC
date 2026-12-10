package com.msmimusic.player;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Native MSMI MUSIC player. The legacy WebView activity is retained as a
 * fallback, while the application launcher uses this native Android screen.
 */
public final class NativeMainActivity extends Activity {
    private static final String SUPABASE = "https://gygcmhsjnlvmottnjfhh.supabase.co";
    private static final String SUPABASE_KEY = "sb_publishable_n9-9XK9I5ghhinAvDFbBjA_Sh52aa0Q";
    private static final String GITHUB_API = "https://api.github.com/repos/shekmohammedirfan/MSMIMUSIC/contents/";
    private static final String SONG_FOLDER = "MSMI_SONG";
    private static final String PREFS = "msmi_native_v2";
    private static final String SESSION_KEY = "encrypted_session";
    private static final String CATALOG_KEY = "catalog_json";
    private static final String PLAYLISTS_KEY = "local_playlists";
    private static final String KEY_ALIAS = "MSMIMUSIC_SESSION_KEY";

    private static final int BG = Color.rgb(9, 9, 11);
    private static final int PANEL = Color.rgb(22, 20, 22);
    private static final int PANEL_2 = Color.rgb(31, 27, 29);
    private static final int ORANGE = Color.rgb(255, 142, 45);
    private static final int WHITE = Color.rgb(248, 246, 244);
    private static final int MUTED = Color.rgb(166, 158, 157);
    private static final int GREEN = Color.rgb(73, 214, 150);

    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private final ArrayList<Song> songs = new ArrayList<>();
    private final ArrayList<Album> albums = new ArrayList<>();
    private final Set<String> selectedPaths = new HashSet<>();
    private final Map<String, Long> recentPaths = new HashMap<>();

    private SharedPreferences preferences;
    private JSONObject session;
    private MediaController mediaController;
    private ListenableFuture<MediaController> controllerFuture;
    private LinearLayout page;
    private LinearLayout pageContent;
    private LinearLayout playerBar;
    private TextView playerSongTitle;
    private TextView playerSongSub;
    private Button playerPlayButton;
    private TextView connectionLabel;
    private String currentScreen = "discover";
    private Album currentAlbum;
    private JSONObject currentPlaylist;
    private boolean remoteVerified;
    private boolean syncing;
    private boolean offlineMode;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        preferences = getSharedPreferences(PREFS, MODE_PRIVATE);
        connectPlaybackService();

        session = readEncryptedSession();
        if (session == null) {
            showLogin();
            return;
        }

        offlineMode = !isOnline();
        remoteVerified = false;
        loadCachedCatalog();
        showHome();
        if (isOnline()) {
            refreshSessionThenSync();
        } else {
            setConnection("OFFLINE · LOCAL MUSIC");
            renderDiscover();
        }
    }

    private void connectPlaybackService() {
        SessionToken token = new SessionToken(this,
                new ComponentName(this, MusicPlaybackService.class));
        controllerFuture = new MediaController.Builder(this, token).buildAsync();
        controllerFuture.addListener(() -> {
            try {
                mediaController = controllerFuture.get();
                mediaController.addListener(new Player.Listener() {
                    @Override public void onMediaItemTransition(MediaItem item, int reason) {
                        updatePlayerBar();
                    }
                    @Override public void onIsPlayingChanged(boolean isPlaying) {
                        updatePlayerBar();
                    }
                    @Override public void onPlaybackStateChanged(int playbackState) {
                        updatePlayerBar();
                        if (playbackState == Player.STATE_ENDED) playRelatedSong();
                    }
                });
                updatePlayerBar();
            } catch (Exception error) {
                android.util.Log.e("MSMIMUSIC", "Media session connection failed", error);
            }
        }, Runnable::run);
    }

    private void showLogin() {
        LinearLayout root = column();
        root.setPadding(dp(26), dp(34), dp(26), dp(26));
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.addView(text("MSMI", 18, ORANGE, true));
        root.addView(text("MUSIC", 38, WHITE, true));
        root.addView(text("YOUR SOUND. YOUR WORLD.", 11, MUTED, true));
        space(root, 28);
        root.addView(text("Welcome back", 25, WHITE, true));
        root.addView(text("Sign in once on this device. Your approved session is saved securely for offline opening.", 13, MUTED, false));
        space(root, 18);

        EditText username = edit("Username", InputType.TYPE_CLASS_TEXT);
        EditText password = edit("Password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        root.addView(username);
        space(root, 12);
        root.addView(password);
        space(root, 16);
        Button login = button("SIGN IN", true);
        root.addView(login);
        TextView note = text("An internet connection is required for the first sign-in. Downloaded songs are available offline afterwards.", 11, MUTED, false);
        note.setPadding(0, dp(16), 0, 0);
        root.addView(note);
        login.setOnClickListener(v -> {
            String user = username.getText().toString().trim();
            String pass = password.getText().toString();
            if (!user.matches("[A-Za-z0-9_]{3,24}") || pass.length() < 8) {
                toast("Enter a valid username and password.");
                return;
            }
            login.setEnabled(false);
            login.setText("VERIFYING ACCOUNT…");
            io.execute(() -> {
                try {
                    JSONObject signed = postJson(SUPABASE + "/auth/v1/token?grant_type=password",
                            new JSONObject().put("email", user.toLowerCase() + "@users.msmi.invalid")
                                    .put("password", pass), null, true);
                    String access = signed.optString("access_token");
                    String refresh = signed.optString("refresh_token");
                    JSONObject authUser = signed.optJSONObject("user");
                    if (authUser == null || access.isEmpty()) throw new Exception("Supabase did not return a signed-in user.");
                    JSONObject profile = fetchProfile(authUser.optString("id"), access);
                    if (!"approved".equals(profile.optString("status"))) {
                        throw new Exception("This account is not approved. Contact the MSMI MUSIC admin.");
                    }
                    JSONObject saved = new JSONObject();
                    saved.put("id", authUser.optString("id"));
                    saved.put("username", profile.optString("username", user));
                    saved.put("role", profile.optString("role", "user"));
                    saved.put("status", profile.optString("status"));
                    saved.put("access_token", access);
                    saved.put("refresh_token", refresh);
                    saved.put("expires_at", System.currentTimeMillis() / 1000L + signed.optLong("expires_in", 3600));
                    session = saved;
                    writeEncryptedSession(saved);
                    remoteVerified = true;
                    offlineMode = false;
                    runOnUiThread(() -> {
                        showHome();
                        syncLibrary();
                        toast("Welcome to MSMI MUSIC.");
                    });
                } catch (Exception error) {
                    runOnUiThread(() -> toast(error.getMessage() == null ? "Sign in failed." : error.getMessage()));
                } finally {
                    runOnUiThread(() -> {
                        login.setEnabled(true);
                        login.setText("SIGN IN");
                    });
                }
            });
        });
        setContentView(root);
    }

    private void refreshSessionThenSync() {
        if (session == null || syncing) return;
        io.execute(() -> {
            try {
                long expires = session.optLong("expires_at", 0);
                if (expires < System.currentTimeMillis() / 1000L + 120) {
                    String refresh = session.optString("refresh_token");
                    if (refresh.isEmpty()) throw new Exception("Saved session expired. Sign in again while online.");
                    JSONObject renewed = postJson(SUPABASE + "/auth/v1/token?grant_type=refresh_token",
                            new JSONObject().put("refresh_token", refresh), null, true);
                    session.put("access_token", renewed.optString("access_token"));
                    session.put("refresh_token", renewed.optString("refresh_token", refresh));
                    session.put("expires_at", System.currentTimeMillis() / 1000L + renewed.optLong("expires_in", 3600));
                }
                JSONObject profile = fetchProfile(session.optString("id"), session.optString("access_token"));
                if (!"approved".equals(profile.optString("status"))) {
                    throw new AccountBlockedException("Your account is no longer approved. Please contact the admin.");
                }
                session.put("role", profile.optString("role", "user"));
                session.put("username", profile.optString("username", session.optString("username")));
                writeEncryptedSession(session);
                remoteVerified = true;
                offlineMode = false;
                runOnUiThread(() -> {
                    showHome();
                    setConnection("CONNECTED · SYNCING MUSIC");
                    syncLibrary();
                });
            } catch (AccountBlockedException blocked) {
                clearSession();
                runOnUiThread(() -> { showLogin(); toast(blocked.getMessage()); });
            } catch (Exception error) {
                remoteVerified = false;
                offlineMode = true;
                runOnUiThread(() -> {
                    setConnection("OFFLINE · LOCAL MUSIC");
                    renderDiscover();
                    toast("Using this device's saved music. Connect to sync the latest songs.");
                });
            }
        });
    }

    private static final class AccountBlockedException extends Exception {
        AccountBlockedException(String message) { super(message); }
    }

    private JSONObject fetchProfile(String userId, String access) throws Exception {
        String url = SUPABASE + "/rest/v1/profiles?select=id,username,role,status&id=eq." + enc(userId);
        JSONArray rows = getJsonArray(url, access, true);
        if (rows.length() == 0) throw new Exception("The MSMI account profile was not found.");
        JSONObject row = rows.getJSONObject(0);
        if (!"approved".equals(row.optString("status"))) {
            throw new AccountBlockedException("Your account is pending, rejected or blocked by the admin.");
        }
        return row;
    }

    private void showHome() {
        page = column();
        page.setBackgroundColor(BG);
        LinearLayout header = row();
        header.setPadding(dp(18), dp(18), dp(18), dp(12));
        LinearLayout brand = column();
        brand.addView(text("MSMI MUSIC", 20, WHITE, true));
        connectionLabel = text(offlineMode ? "OFFLINE · LOCAL MUSIC" : "CONNECTED", 9, ORANGE, true);
        brand.addView(connectionLabel);
        header.addView(brand, new LinearLayout.LayoutParams(0, -2, 1));
        Button sync = button("↻ SYNC", false);
        sync.setOnClickListener(v -> {
            if (!isOnline()) { toast("Connect to the internet to sync songs."); return; }
            syncLibrary();
        });
        header.addView(sync);
        if (remoteVerified && "admin".equals(session == null ? "" : session.optString("role"))) {
            Button admin = button("ADMIN", false);
            admin.setOnClickListener(v -> renderAdminAlbumBuilder());
            header.addView(admin);
        }
        Button logout = button("EXIT", false);
        logout.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setMessage("Sign out of this device?")
                .setNegativeButton("CANCEL", null)
                .setPositiveButton("SIGN OUT", (dialog, which) -> {
                    clearSession();
                    songs.clear();
                    albums.clear();
                    showLogin();
                }).show());
        header.addView(logout);
        page.addView(header);

        LinearLayout tabs = row();
        tabs.setPadding(dp(12), 0, dp(12), dp(10));
        tabs.addView(tab("DISCOVER", "discover"));
        tabs.addView(tab("PLAYLISTS", "playlists"));
        tabs.addView(tab("SEARCH", "search"));
        page.addView(tabs);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        pageContent = column();
        pageContent.setPadding(dp(16), dp(6), dp(16), dp(24));
        scroll.addView(pageContent);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));

        playerBar = row();
        playerBar.setGravity(Gravity.CENTER_VERTICAL);
        playerBar.setPadding(dp(14), dp(10), dp(14), dp(10));
        playerBar.setBackgroundColor(Color.rgb(25, 22, 22));
        LinearLayout now = column();
        playerSongTitle = text("Choose a song", 12, WHITE, true);
        playerSongSub = text("MSMI MUSIC · READY", 9, MUTED, false);
        now.addView(playerSongTitle);
        now.addView(playerSongSub);
        playerBar.addView(now, new LinearLayout.LayoutParams(0, -2, 1));
        playerPlayButton = button("▶", true);
        playerPlayButton.setOnClickListener(v -> {
            if (mediaController == null) { toast("Player is starting. Try again."); return; }
            if (mediaController.isPlaying()) mediaController.pause(); else mediaController.play();
            updatePlayerBar();
        });
        playerBar.addView(playerPlayButton);
        page.addView(playerBar);
        setContentView(page);
        renderDiscover();
        updatePlayerBar();
    }

    private View tab(String label, String screen) {
        Button b = button(label, screen.equals(currentScreen));
        b.setTextSize(10);
        b.setOnClickListener(v -> {
            currentScreen = screen;
            if ("discover".equals(screen)) renderDiscover();
            else if ("playlists".equals(screen)) renderPlaylists();
            else renderSearch();
        });
        return b;
    }

    private void renderAdminAlbumBuilder() {
        if (!remoteVerified || session == null || !"admin".equals(session.optString("role"))) {
            toast("Admin access needs an online profile check.");
            return;
        }
        currentScreen = "admin";
        selectedPaths.clear();
        pageContent.removeAllViews();
        Button back = button("← DISCOVER", false);
        back.setOnClickListener(v -> renderDiscover());
        pageContent.addView(back);
        pageContent.addView(text("ADMIN MUSIC STUDIO", 10, ORANGE, true));
        pageContent.addView(text("Publish movie albums", 24, WHITE, true));
        pageContent.addView(text("Choose songs from GitHub, assign the movie title and publish one album group to all users.", 12, MUTED, false));
        EditText movie = edit("Movie / album title", InputType.TYPE_CLASS_TEXT);
        EditText artist = edit("Artist (optional)", InputType.TYPE_CLASS_TEXT);
        EditText artwork = edit("Artwork URL (optional)", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        pageContent.addView(movie); pageContent.addView(artist); pageContent.addView(artwork);
        CheckBox publish = new CheckBox(this);
        publish.setText("Publish this album in Discover");
        publish.setTextColor(WHITE);
        publish.setChecked(true);
        publish.setButtonTintList(android.content.res.ColorStateList.valueOf(ORANGE));
        pageContent.addView(publish);
        EditText search = edit("Filter songs by title, movie or artist", InputType.TYPE_CLASS_TEXT);
        pageContent.addView(search);
        LinearLayout list = column();
        pageContent.addView(list);
        Runnable populate = () -> {
            list.removeAllViews();
            String term = search.getText().toString().trim().toLowerCase();
            for (Song song : songs) {
                String searchable = (song.title + " " + song.movie + " " + song.artist).toLowerCase();
                if (!searchable.contains(term)) continue;
                CheckBox choice = new CheckBox(this);
                choice.setText(song.title + "  ·  " + song.movie);
                choice.setTextColor(WHITE);
                choice.setTextSize(11);
                choice.setButtonTintList(android.content.res.ColorStateList.valueOf(ORANGE));
                choice.setChecked(selectedPaths.contains(song.path));
                choice.setOnCheckedChangeListener((button, checked) -> {
                    if (checked) selectedPaths.add(song.path); else selectedPaths.remove(song.path);
                });
                list.addView(choice);
            }
        };
        populate.run();
        search.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { populate.run(); }
            @Override public void afterTextChanged(android.text.Editable s) {}
        });
        LinearLayout selectActions = row();
        Button selectAll = button("SELECT ALL", false);
        selectAll.setOnClickListener(v -> {
            String term = search.getText().toString().trim().toLowerCase();
            for (Song song : songs) {
                if ((song.title + " " + song.movie + " " + song.artist).toLowerCase().contains(term)) {
                    selectedPaths.add(song.path);
                }
            }
            populate.run();
        });
        Button clear = button("CLEAR", false);
        clear.setOnClickListener(v -> { selectedPaths.clear(); populate.run(); });
        selectActions.addView(selectAll, new LinearLayout.LayoutParams(0, -2, 1));
        selectActions.addView(clear, new LinearLayout.LayoutParams(0, -2, 1));
        pageContent.addView(selectActions);
        Button save = button("SAVE & PUBLISH ALBUM GROUP", true);
        save.setOnClickListener(v -> publishNativeAlbum(movie.getText().toString().trim(),
                artist.getText().toString().trim(), artwork.getText().toString().trim(), publish.isChecked(), save));
        pageContent.addView(save);
    }

    private void publishNativeAlbum(String movie, String artist, String artwork, boolean published, Button button) {
        if (movie.isEmpty() || selectedPaths.isEmpty()) {
            toast("Enter a movie name and select at least one song.");
            return;
        }
        JSONArray rows = new JSONArray();
        for (Song song : songs) {
            if (!selectedPaths.contains(song.path)) continue;
            JSONObject row = new JSONObject();
            try {
                row.put("song_path", song.path);
                row.put("movie_title", movie);
                row.put("album_title", movie);
                row.put("artist", artist.isEmpty() ? "Various Artists" : artist);
                row.put("artwork_url", artwork.isEmpty() ? JSONObject.NULL : artwork);
                row.put("published", published);
                row.put("updated_by", session.optString("id"));
                rows.put(row);
            } catch (Exception ignored) {}
        }
        button.setEnabled(false);
        button.setText("PUBLISHING…");
        io.execute(() -> {
            try {
                request(SUPABASE + "/rest/v1/music_album_groups?on_conflict=song_path",
                        "POST", rows.toString(), session.optString("access_token"), true);
                for (Song song : songs) {
                    if (!selectedPaths.contains(song.path)) continue;
                    song.movie = movie;
                    if (!artist.isEmpty()) song.artist = artist;
                    if (!artwork.isEmpty()) song.art = artwork;
                }
                selectedPaths.clear();
                saveCatalog();
                buildAlbums();
                runOnUiThread(() -> {
                    button.setEnabled(true);
                    button.setText("SAVE & PUBLISH ALBUM GROUP");
                    renderDiscover();
                    toast("Movie album published for all signed-in users.");
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    button.setEnabled(true);
                    button.setText("SAVE & PUBLISH ALBUM GROUP");
                    toast("Album publish failed: " + error.getMessage());
                });
            }
        });
    }

    private void renderDiscover() {
        if (pageContent == null) return;
        currentScreen = "discover";
        pageContent.removeAllViews();
        pageContent.addView(text("YOUR MUSIC, YOUR COLLECTION", 10, ORANGE, true));
        pageContent.addView(text("Albums & Movies", 26, WHITE, true));
        pageContent.addView(text(songs.size() + " songs · " + albums.size() + " albums", 11, MUTED, false));
        if (albums.isEmpty()) {
            space(pageContent, 16);
            pageContent.addView(text(offlineMode ? "No downloaded music is available yet." : "Sync the library to load songs and albums.", 13, MUTED, false));
            Button refresh = button("SYNC LATEST SONGS", true);
            refresh.setOnClickListener(v -> syncLibrary());
            pageContent.addView(refresh);
            return;
        }

        ArrayList<Album> recentlyAdded = new ArrayList<>();
        for (Album a : albums) if (a.recent) recentlyAdded.add(a);
        if (!recentlyAdded.isEmpty()) {
            sectionTitle(pageContent, "Recently Added", recentlyAdded.size() + " albums");
            addAlbumGrid(pageContent, recentlyAdded);
        }
        sectionTitle(pageContent, "All Albums", albums.size() + " collections");
        addAlbumGrid(pageContent, albums);
    }

    private void addAlbumGrid(LinearLayout parent, List<Album> list) {
        for (int i = 0; i < list.size(); i += 2) {
            LinearLayout line = row();
            Album left = list.get(i);
            line.addView(albumCard(left), new LinearLayout.LayoutParams(0, -2, 1));
            if (i + 1 < list.size()) line.addView(albumCard(list.get(i + 1)), new LinearLayout.LayoutParams(0, -2, 1));
            else line.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
            parent.addView(line);
            space(parent, 10);
        }
    }

    private View albumCard(Album album) {
        LinearLayout card = column();
        card.setPadding(dp(10), dp(10), dp(10), dp(12));
        card.setBackground(round(PANEL, 16));
        ImageView art = new ImageView(this);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        art.setBackground(round(Color.rgb(58, 37, 25), 12));
        art.setImageDrawable(null);
        card.addView(art, new LinearLayout.LayoutParams(-1, dp(145)));
        if (!album.art.isEmpty()) loadArtwork(album.art, art);
        else art.setImageDrawable(round(Color.rgb(55, 34, 22), 12));
        TextView title = text(album.name, 13, WHITE, true);
        title.setMaxLines(2);
        title.setPadding(0, dp(9), 0, dp(2));
        card.addView(title);
        TextView meta = text(album.artist + " · " + album.songs.size() + " songs", 10, MUTED, false);
        meta.setMaxLines(2);
        card.addView(meta);
        int saved = 0;
        for (Song song : album.songs) if (song.isSaved()) saved++;
        card.addView(text("OFFLINE " + saved + "/" + album.songs.size(), 9, saved == album.songs.size() ? GREEN : ORANGE, true));
        card.setOnClickListener(v -> showAlbum(album));
        return card;
    }

    private void showAlbum(Album album) {
        currentScreen = "album";
        currentAlbum = album;
        selectedPaths.clear();
        pageContent.removeAllViews();
        Button back = button("← DISCOVER", false);
        back.setOnClickListener(v -> renderDiscover());
        pageContent.addView(back);
        LinearLayout coverRow = row();
        ImageView art = new ImageView(this);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        art.setBackground(round(PANEL_2, 14));
        coverRow.addView(art, new LinearLayout.LayoutParams(dp(124), dp(124)));
        if (!album.art.isEmpty()) loadArtwork(album.art, art);
        LinearLayout details = column();
        details.setPadding(dp(14), dp(3), 0, 0);
        details.addView(text("MOVIE / ALBUM", 9, ORANGE, true));
        TextView title = text(album.name, 22, WHITE, true);
        title.setMaxLines(3);
        details.addView(title);
        details.addView(text(album.artist + " · " + album.songs.size() + " songs", 10, MUTED, false));
        coverRow.addView(details, new LinearLayout.LayoutParams(0, -2, 1));
        pageContent.addView(coverRow);
        space(pageContent, 14);
        LinearLayout actions = row();
        Button playAll = button("▶ PLAY ALBUM", true);
        playAll.setOnClickListener(v -> playSongs(album.songs, false));
        Button shuffle = button("⤨ SHUFFLE", false);
        shuffle.setOnClickListener(v -> playSongs(album.songs, true));
        actions.addView(playAll, new LinearLayout.LayoutParams(0, -2, 1));
        actions.addView(shuffle, new LinearLayout.LayoutParams(0, -2, 1));
        pageContent.addView(actions);
        Button addSelected = button("ADD SELECTED SONGS TO PLAYLIST", false);
        addSelected.setOnClickListener(v -> choosePlaylistForSelected());
        pageContent.addView(addSelected);
        sectionTitle(pageContent, "Songs", "Saved status for each track");
        for (Song song : album.songs) pageContent.addView(songRow(song, true));
    }

    private View songRow(Song song, boolean selectable) {
        LinearLayout outer = row();
        outer.setGravity(Gravity.CENTER_VERTICAL);
        outer.setPadding(dp(10), dp(9), dp(8), dp(9));
        outer.setBackground(round(PANEL, 12));
        LinearLayout copy = column();
        TextView title = text(song.title, 12, WHITE, true);
        title.setMaxLines(2);
        copy.addView(title);
        copy.addView(text((song.artist.isEmpty() ? "Unknown Artist" : song.artist) + " · MOVIE: " + song.movie,
                9, MUTED, false));
        copy.addView(text(song.isSaved() ? "✓ SAVED OFFLINE" : "NOT SAVED", 9,
                song.isSaved() ? GREEN : ORANGE, true));
        outer.addView(copy, new LinearLayout.LayoutParams(0, -2, 1));
        if (selectable) {
            CheckBox check = new CheckBox(this);
            check.setButtonTintList(android.content.res.ColorStateList.valueOf(ORANGE));
            check.setOnCheckedChangeListener((button, checked) -> {
                if (checked) selectedPaths.add(song.path); else selectedPaths.remove(song.path);
            });
            outer.addView(check);
        }
        Button play = button("▶", false);
        play.setOnClickListener(v -> playSongs(java.util.Collections.singletonList(song), false));
        outer.addView(play);
        Button save = button(song.isSaved() ? "✓" : "⇩", false);
        save.setEnabled(!song.isSaved());
        save.setOnClickListener(v -> downloadSong(song, save));
        outer.addView(save);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(7);
        outer.setLayoutParams(lp);
        return outer;
    }

    private void renderSearch() {
        if (pageContent == null) return;
        currentScreen = "search";
        pageContent.removeAllViews();
        pageContent.addView(text("SEARCH YOUR MUSIC", 10, ORANGE, true));
        EditText query = edit("Song, movie or artist", InputType.TYPE_CLASS_TEXT);
        pageContent.addView(query);
        LinearLayout results = column();
        pageContent.addView(results);
        query.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                String q = s.toString().toLowerCase().trim();
                results.removeAllViews();
                for (Song song : songs) {
                    if ((song.title + " " + song.movie + " " + song.artist).toLowerCase().contains(q)) {
                        results.addView(songRow(song, false));
                    }
                }
            }
            @Override public void afterTextChanged(android.text.Editable s) {}
        });
        query.setText("");
    }

    private void renderPlaylists() {
        if (pageContent == null) return;
        currentScreen = "playlists";
        pageContent.removeAllViews();
        pageContent.addView(text("YOUR COLLECTION", 10, ORANGE, true));
        pageContent.addView(text("My Playlists", 26, WHITE, true));
        Button create = button("+ CREATE PLAYLIST", true);
        create.setOnClickListener(v -> createPlaylist());
        pageContent.addView(create);
        JSONArray playlists = getPlaylists();
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject playlist = playlists.optJSONObject(i);
            if (playlist == null) continue;
            LinearLayout card = row();
            card.setPadding(dp(13), dp(13), dp(10), dp(13));
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setBackground(round(PANEL, 13));
            LinearLayout textCol = column();
            String name = playlist.optString("name", "Playlist");
            textCol.addView(text(name, 13, WHITE, true));
            textCol.addView(text(playlist.optJSONArray("paths") == null ? "0 songs" :
                    playlist.optJSONArray("paths").length() + " songs", 10, MUTED, false));
            card.addView(textCol, new LinearLayout.LayoutParams(0, -2, 1));
            Button open = button("OPEN", false);
            open.setOnClickListener(v -> openPlaylist(playlist));
            card.addView(open);
            pageContent.addView(card);
            space(pageContent, 8);
        }
        if (playlists.length() == 0) pageContent.addView(text("Create a playlist to collect your favourite tracks.", 12, MUTED, false));
    }

    private void createPlaylist() {
        EditText input = edit("Playlist name", InputType.TYPE_CLASS_TEXT);
        new AlertDialog.Builder(this).setTitle("Create playlist").setView(input)
                .setNegativeButton("CANCEL", null)
                .setPositiveButton("CREATE", (d, w) -> {
                    String name = input.getText().toString().trim();
                    if (name.isEmpty()) return;
                    JSONArray list = getPlaylists();
                    JSONObject playlist = new JSONObject();
                    try {
                        playlist.put("id", "local-" + System.currentTimeMillis());
                        playlist.put("name", name);
                        playlist.put("paths", new JSONArray());
                        list.put(playlist);
                    } catch (Exception ignored) {}
                    savePlaylists(list);
                    renderPlaylists();
                }).show();
    }

    private void openPlaylist(JSONObject playlist) {
        currentPlaylist = playlist;
        currentScreen = "playlist-detail";
        pageContent.removeAllViews();
        Button back = button("← PLAYLISTS", false);
        back.setOnClickListener(v -> renderPlaylists());
        pageContent.addView(back);
        pageContent.addView(text(playlist.optString("name", "Playlist"), 25, WHITE, true));
        LinearLayout actions = row();
        Button rename = button("EDIT NAME", false);
        rename.setOnClickListener(v -> renamePlaylist(playlist));
        Button play = button("▶ PLAY", true);
        play.setOnClickListener(v -> playPlaylist(playlist, false));
        Button shuffle = button("⤨ SHUFFLE", false);
        shuffle.setOnClickListener(v -> playPlaylist(playlist, true));
        actions.addView(rename, new LinearLayout.LayoutParams(0, -2, 1));
        actions.addView(play, new LinearLayout.LayoutParams(0, -2, 1));
        actions.addView(shuffle, new LinearLayout.LayoutParams(0, -2, 1));
        pageContent.addView(actions);
        JSONArray paths = playlist.optJSONArray("paths");
        int count = paths == null ? 0 : paths.length();
        for (int i = 0; i < count; i++) {
            String path = paths.optString(i);
            Song song = songByPath(path);
            if (song == null) continue;
            final int pos = i;
            LinearLayout line = row();
            line.setGravity(Gravity.CENTER_VERTICAL);
            line.addView(songRow(song, false), new LinearLayout.LayoutParams(0, -2, 1));
            Button up = button("↑", false);
            up.setOnClickListener(v -> movePlaylistSong(playlist, pos, -1));
            Button down = button("↓", false);
            down.setOnClickListener(v -> movePlaylistSong(playlist, pos, 1));
            Button remove = button("×", false);
            remove.setOnClickListener(v -> removePlaylistSong(playlist, path));
            line.addView(up); line.addView(down); line.addView(remove);
            pageContent.addView(line);
        }
        Button delete = button("DELETE PLAYLIST", false);
        delete.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("Delete this playlist?")
                .setNegativeButton("CANCEL", null).setPositiveButton("DELETE", (d, w) -> {
                    JSONArray all = getPlaylists();
                    JSONArray keep = new JSONArray();
                    for (int i = 0; i < all.length(); i++) {
                        JSONObject item = all.optJSONObject(i);
                        if (item != null && !item.optString("id").equals(playlist.optString("id"))) keep.put(item);
                    }
                    savePlaylists(keep); renderPlaylists();
                }).show());
        pageContent.addView(delete);
    }

    private void renamePlaylist(JSONObject playlist) {
        EditText input = edit("Playlist name", InputType.TYPE_CLASS_TEXT);
        input.setText(playlist.optString("name"));
        new AlertDialog.Builder(this).setTitle("Rename playlist").setView(input)
                .setNegativeButton("CANCEL", null).setPositiveButton("SAVE", (d, w) -> {
                    try { playlist.put("name", input.getText().toString().trim()); }
                    catch (Exception ignored) {}
                    persistPlaylistObject(playlist); openPlaylist(playlist);
                }).show();
    }

    private void movePlaylistSong(JSONObject playlist, int index, int direction) {
        JSONArray paths = playlist.optJSONArray("paths");
        if (paths == null) return;
        int target = index + direction;
        if (target < 0 || target >= paths.length()) return;
        ArrayList<String> values = new ArrayList<>();
        for (int i = 0; i < paths.length(); i++) values.add(paths.optString(i));
        Collections.swap(values, index, target);
        try {
            JSONArray updated = new JSONArray();
            for (String value : values) updated.put(value);
            playlist.put("paths", updated);
        } catch (Exception ignored) {}
        persistPlaylistObject(playlist);
        openPlaylist(playlist);
    }

    private void removePlaylistSong(JSONObject playlist, String path) {
        JSONArray paths = playlist.optJSONArray("paths");
        if (paths == null) return;
        JSONArray updated = new JSONArray();
        for (int i = 0; i < paths.length(); i++) if (!path.equals(paths.optString(i))) updated.put(paths.optString(i));
        try { playlist.put("paths", updated); } catch (Exception ignored) {}
        persistPlaylistObject(playlist);
        openPlaylist(playlist);
    }

    private void choosePlaylistForSelected() {
        if (selectedPaths.isEmpty()) { toast("Select songs first."); return; }
        JSONArray list = getPlaylists();
        if (list.length() == 0) { createPlaylist(); return; }
        String[] names = new String[list.length()];
        for (int i = 0; i < list.length(); i++) names[i] = list.optJSONObject(i).optString("name", "Playlist");
        new AlertDialog.Builder(this).setTitle("Add selected songs").setItems(names, (d, which) -> {
            JSONObject target = list.optJSONObject(which);
            JSONArray paths = target.optJSONArray("paths");
            if (paths == null) paths = new JSONArray();
            for (String path : selectedPaths) {
                boolean exists = false;
                for (int i = 0; i < paths.length(); i++) if (path.equals(paths.optString(i))) exists = true;
                if (!exists) paths.put(path);
            }
            try { target.put("paths", paths); } catch (Exception ignored) {}
            persistPlaylistObject(target);
            selectedPaths.clear();
            toast("Songs added to playlist.");
        }).show();
    }

    private void playPlaylist(JSONObject playlist, boolean shuffle) {
        JSONArray paths = playlist.optJSONArray("paths");
        ArrayList<Song> list = new ArrayList<>();
        if (paths != null) for (int i = 0; i < paths.length(); i++) {
            Song song = songByPath(paths.optString(i));
            if (song != null) list.add(song);
        }
        playSongs(list, shuffle);
    }

    private JSONArray getPlaylists() {
        try { return new JSONArray(preferences.getString(PLAYLISTS_KEY, "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }

    private void savePlaylists(JSONArray list) {
        preferences.edit().putString(PLAYLISTS_KEY, list.toString()).apply();
    }

    private void persistPlaylistObject(JSONObject updated) {
        JSONArray all = getPlaylists();
        JSONArray copy = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject item = all.optJSONObject(i);
            if (item != null) copy.put(item.optString("id").equals(updated.optString("id")) ? updated : item);
        }
        savePlaylists(copy);
    }

    private void playSongs(List<Song> queue, boolean shuffle) {
        if (mediaController == null) { toast("The native player is connecting. Try again."); return; }
        ArrayList<Song> playable = new ArrayList<>(queue);
        if (shuffle) Collections.shuffle(playable);
        ArrayList<MediaItem> items = new ArrayList<>();
        for (Song song : playable) {
            if (offlineMode && !song.isSaved()) continue;
            String source = song.isSaved() ? Uri.fromFile(song.localFile()).toString() : song.url;
            MediaMetadata metadata = new MediaMetadata.Builder()
                    .setTitle(song.title)
                    .setArtist(song.artist)
                    .setAlbumTitle(song.movie)
                    .build();
            items.add(new MediaItem.Builder().setUri(source).setMediaMetadata(metadata).build());
        }
        if (items.isEmpty()) { toast("No songs in this selection."); return; }
        mediaController.setMediaItems(items, 0, 0);
        mediaController.prepare();
        mediaController.play();
        updatePlayerBar();
    }

    private final Set<String> relatedHistory = new HashSet<>();

    private void playRelatedSong() {
        if (mediaController == null || songs.size() < 2) return;
        MediaItem current = mediaController.getCurrentMediaItem();
        String title = current == null || current.mediaMetadata.title == null
                ? "" : current.mediaMetadata.title.toString();
        String movie = current == null || current.mediaMetadata.albumTitle == null
                ? "" : current.mediaMetadata.albumTitle.toString();
        ArrayList<Song> candidates = new ArrayList<>();
        for (Song song : songs) {
            if (song.title.equals(title) || relatedHistory.contains(song.path)) continue;
            if (!movie.isEmpty() && !movie.equals("Unassigned") && movie.equalsIgnoreCase(song.movie)) {
                candidates.add(song);
            }
        }
        if (candidates.isEmpty()) {
            for (Song song : songs) {
                if (!song.title.equals(title) && !relatedHistory.contains(song.path)) candidates.add(song);
            }
        }
        if (candidates.isEmpty()) {
            relatedHistory.clear();
            for (Song song : songs) if (!song.title.equals(title)) candidates.add(song);
        }
        if (candidates.isEmpty()) return;
        Song next = candidates.get((int) (Math.random() * candidates.size()));
        relatedHistory.add(next.path);
        playSongs(Collections.singletonList(next), false);
    }

    private void updatePlayerBar() {
        if (playerBar == null) return;
        runOnUiThread(() -> {
            if (mediaController == null || mediaController.getMediaItemCount() == 0) {
                playerSongTitle.setText("Choose a song");
                playerSongSub.setText("MSMI MUSIC · READY");
                playerPlayButton.setText("▶");
                return;
            }
            MediaMetadata metadata = mediaController.getMediaMetadata();
            playerSongTitle.setText(metadata.title == null ? "MSMI MUSIC" : metadata.title);
            playerSongSub.setText(metadata.albumTitle == null ? "Now playing" : metadata.albumTitle);
            playerPlayButton.setText(mediaController.isPlaying() ? "Ⅱ" : "▶");
        });
    }

    private void downloadSong(Song song, Button button) {
        if (!isOnline()) { toast("Connect to the internet to save this song."); return; }
        button.setEnabled(false); button.setText("…");
        io.execute(() -> {
            File music = new File(getFilesDir(), "music");
            if (!music.exists()) music.mkdirs();
            File target = new File(music, Integer.toHexString(song.path.hashCode()) + "-" + safeName(song.title) + ".audio");
            try {
                downloadFile(song.url, target);
                song.localPath = target.getAbsolutePath();
                saveCatalog();
                runOnUiThread(() -> {
                    button.setText("✓");
                    button.setEnabled(false);
                    toast(song.title + " saved offline.");
                    if ("album".equals(currentScreen) && currentAlbum != null) showAlbum(currentAlbum);
                });
            } catch (Exception error) {
                target.delete();
                runOnUiThread(() -> {
                    button.setEnabled(true); button.setText("⇩");
                    toast("Download failed: " + error.getMessage());
                });
            }
        });
    }

    private void syncLibrary() {
        if (syncing) return;
        if (!isOnline()) { toast("Connect to the internet to sync the library."); return; }
        syncing = true;
        setConnection("SYNCING LATEST SONGS…");
        io.execute(() -> {
            try {
                if (session == null) throw new Exception("Sign in again to sync music.");
                JSONArray remote = fetchGitHubSongs();
                Map<String, JSONObject> old = new HashMap<>();
                for (Song song : songs) old.put(song.path, song.toJson());
                ArrayList<Song> refreshed = new ArrayList<>();
                long now = System.currentTimeMillis();
                for (int i = 0; i < remote.length(); i++) {
                    JSONObject row = remote.optJSONObject(i);
                    if (row == null) continue;
                    String path = row.optString("path");
                    if (path.isEmpty()) continue;
                    Song prior = songByPath(path);
                    Song song = prior == null ? new Song() : prior;
                    song.path = path;
                    song.title = prior == null ? cleanTitle(lastSegment(path)) : prior.title;
                    song.artist = prior == null ? "Unknown Artist" : prior.artist;
                    song.movie = prior == null ? "Unassigned" : prior.movie;
                    song.url = row.optString("download_url",
                            "https://raw.githubusercontent.com/shekmohammedirfan/MSMIMUSIC/main/" + encodePath(path));
                    song.size = row.optLong("size");
                    song.recent = prior == null && !old.isEmpty();
                    song.art = prior == null ? "" : prior.art;
                    song.localPath = prior == null ? "" : prior.localPath;
                    refreshed.add(song);
                }
                Map<String, JSONObject> groups = fetchPublishedGroups();
                for (Song song : refreshed) {
                    JSONObject group = groups.get(song.path);
                    if (group != null) {
                        song.movie = group.optString("movie_title", "Unassigned");
                        song.artist = group.optString("artist", song.artist);
                        song.art = group.optString("artwork_url", "");
                    }
                }
                songs.clear();
                songs.addAll(refreshed);
                buildAlbums();
                saveCatalog();
                offlineMode = false;
                runOnUiThread(() -> {
                    syncing = false;
                    setConnection("SYNCED · " + songs.size() + " SONGS");
                    if ("discover".equals(currentScreen) || "album".equals(currentScreen)) renderDiscover();
                    else if ("search".equals(currentScreen)) renderSearch();
                    toast("Library is up to date.");
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    syncing = false;
                    offlineMode = true;
                    setConnection("OFFLINE · LOCAL MUSIC");
                    renderDiscover();
                    toast("Sync failed. Showing saved library: " + error.getMessage());
                });
            }
        });
    }

    private JSONArray fetchGitHubSongs() throws Exception {
        ArrayList<String> pending = new ArrayList<>();
        Set<String> visited = new HashSet<>();
        pending.add(SONG_FOLDER);
        JSONArray files = new JSONArray();
        while (!pending.isEmpty()) {
            String path = pending.remove(0);
            if (!visited.add(path)) continue;
            String url = GITHUB_API + encodePath(path) + "?ref=main";
            JSONArray entries = getJsonArray(url, null, false);
            for (int i = 0; i < entries.length(); i++) {
                JSONObject entry = entries.optJSONObject(i);
                if (entry == null) continue;
                if ("dir".equals(entry.optString("type"))) {
                    pending.add(entry.optString("path"));
                    continue;
                }
                if (!"file".equals(entry.optString("type"))) continue;
                String file = entry.optString("path");
                String ext = file.contains(".") ? file.substring(file.lastIndexOf('.') + 1).toLowerCase() : "";
                if (!java.util.Arrays.asList("mp3", "wav", "flac", "m4a", "aac", "ogg", "oga", "opus").contains(ext)) continue;
                files.put(entry);
            }
        }
        return files;
    }

    private Map<String, JSONObject> fetchPublishedGroups() {
        Map<String, JSONObject> groups = new HashMap<>();
        try {
            String url = SUPABASE + "/rest/v1/music_album_groups?select=song_path,movie_title,artist,artwork_url&published=eq.true";
            JSONArray rows = getJsonArray(url, session.optString("access_token"), true);
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row != null) groups.put(row.optString("song_path"), row);
            }
        } catch (Exception error) {
            android.util.Log.w("MSMIMUSIC", "Published album groups could not be loaded", error);
        }
        return groups;
    }

    private void buildAlbums() {
        LinkedHashMap<String, Album> map = new LinkedHashMap<>();
        for (Song song : songs) {
            String key = song.movie == null || song.movie.trim().isEmpty() || "Unassigned".equals(song.movie)
                    ? "single:" + song.path : "movie:" + song.movie.trim().toLowerCase();
            Album album = map.get(key);
            if (album == null) {
                album = new Album();
                album.key = key;
                album.name = "Unassigned".equals(song.movie) ? song.title : song.movie;
                album.artist = song.artist == null ? "Various Artists" : song.artist;
                album.art = song.art == null ? "" : song.art;
                map.put(key, album);
            } else if (!album.artist.equals(song.artist)) {
                album.artist = "Various Artists";
            }
            album.songs.add(song);
            album.recent = album.recent || song.recent;
            if (album.art.isEmpty() && song.art != null) album.art = song.art;
        }
        albums.clear();
        albums.addAll(map.values());
        albums.sort((a, b) -> a.name.compareToIgnoreCase(b.name));
    }

    private Song songFromJson(JSONObject o) {
        Song song = new Song();
        song.path = o.optString("path");
        song.title = o.optString("title");
        song.artist = o.optString("artist", "Unknown Artist");
        song.movie = o.optString("movie", "Unassigned");
        song.art = o.optString("art");
        song.url = o.optString("url");
        song.localPath = o.optString("localPath");
        song.size = o.optLong("size");
        song.recent = o.optBoolean("recent", false);
        return song;
    }

    private void loadCachedCatalog() {
        try {
            JSONArray saved = new JSONArray(preferences.getString(CATALOG_KEY, "[]"));
            for (int i = 0; i < saved.length(); i++) {
                JSONObject row = saved.optJSONObject(i);
                if (row != null) songs.add(songFromJson(row));
            }
            buildAlbums();
        } catch (Exception ignored) {}
    }

    private void saveCatalog() {
        JSONArray saved = new JSONArray();
        for (Song song : songs) saved.put(song.toJson());
        preferences.edit().putString(CATALOG_KEY, saved.toString()).apply();
    }

    private Song songByPath(String path) {
        for (Song song : songs) if (song.path.equals(path)) return song;
        return null;
    }

    private void loadArtwork(String url, ImageView image) {
        io.execute(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(8000); conn.setReadTimeout(12000);
                conn.connect();
                InputStream in = conn.getInputStream();
                android.graphics.Bitmap bitmap = android.graphics.BitmapFactory.decodeStream(in);
                in.close(); conn.disconnect();
                if (bitmap != null) runOnUiThread(() -> image.setImageBitmap(bitmap));
            } catch (Exception ignored) {}
        });
    }

    private JSONObject postJson(String url, JSONObject body, String bearer, boolean supabase) throws Exception {
        String response = request(url, "POST", body.toString(), bearer, supabase);
        return new JSONObject(response);
    }

    private JSONArray getJsonArray(String url, String bearer, boolean supabase) throws Exception {
        return new JSONArray(request(url, "GET", null, bearer, supabase));
    }

    private String request(String url, String method, String body, String bearer, boolean supabase) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(20000);
        conn.setRequestProperty("Accept", "application/json");
        if (supabase) {
            conn.setRequestProperty("apikey", SUPABASE_KEY);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Prefer", "resolution=merge-duplicates,return=representation");
        } else {
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        }
        if (bearer != null && !bearer.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + bearer);
        if (body != null) {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = conn.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
        }
        int status = conn.getResponseCode();
        InputStream stream = status >= 200 && status < 300 ? conn.getInputStream() : conn.getErrorStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (stream != null) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stream.read(buffer)) != -1) out.write(buffer, 0, read);
            stream.close();
        }
        conn.disconnect();
        String response = out.toString("UTF-8");
        if (status < 200 || status >= 300) throw new Exception("Server response " + status + ": " + response);
        return response;
    }

    private void downloadFile(String source, File target) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(source).openConnection();
        conn.setConnectTimeout(15000); conn.setReadTimeout(30000);
        conn.connect();
        if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) throw new Exception("HTTP " + conn.getResponseCode());
        try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
        conn.disconnect();
    }

    private JSONObject readEncryptedSession() {
        try {
            String packed = preferences.getString(SESSION_KEY, "");
            if (packed.isEmpty()) return null;
            byte[] bytes = Base64.decode(packed, Base64.NO_WRAP);
            byte[] iv = java.util.Arrays.copyOfRange(bytes, 0, 12);
            byte[] encrypted = java.util.Arrays.copyOfRange(bytes, 12, bytes.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getSecretKey(), new GCMParameterSpec(128, iv));
            return new JSONObject(new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8));
        } catch (Exception error) {
            android.util.Log.w("MSMIMUSIC", "Encrypted local session could not be restored", error);
            preferences.edit().remove(SESSION_KEY).apply();
            return null;
        }
    }

    private void writeEncryptedSession(JSONObject data) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getSecretKey());
            byte[] encrypted = cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            byte[] packed = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, packed, 0, iv.length);
            System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);
            preferences.edit().putString(SESSION_KEY, Base64.encodeToString(packed, Base64.NO_WRAP)).apply();
        } catch (Exception error) {
            android.util.Log.e("MSMIMUSIC", "Could not save encrypted session", error);
            toast("Secure local session storage is unavailable.");
        }
    }

    private SecretKey getSecretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private void clearSession() {
        preferences.edit().remove(SESSION_KEY).apply();
        session = null;
    }

    private boolean isOnline() {
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        android.net.Network network = cm == null ? null : cm.getActiveNetwork();
        android.net.NetworkCapabilities capabilities = network == null ? null : cm.getNetworkCapabilities(network);
        return capabilities != null && (capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                || capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)
                || capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET));
    }

    private void setConnection(String value) {
        runOnUiThread(() -> { if (connectionLabel != null) connectionLabel.setText(value); });
    }

    private static String lastSegment(String path) {
        int pos = path.lastIndexOf('/');
        return pos >= 0 ? path.substring(pos + 1) : path;
    }

    private static String cleanTitle(String file) {
        int dot = file.lastIndexOf('.');
        if (dot > 0) file = file.substring(0, dot);
        return file.replace('_', ' ').replace('-', ' ').replaceAll("\\s+", " ").trim();
    }

    private static String safeName(String value) {
        return value.replaceAll("[^A-Za-z0-9_-]", "_");
    }

    private static String encodePath(String path) {
        String[] parts = path.split("/");
        StringBuilder encoded = new StringBuilder();
        for (String part : parts) {
            if (encoded.length() > 0) encoded.append('/');
            try { encoded.append(URLEncoder.encode(part, "UTF-8").replace("+", "%20")); }
            catch (Exception ignored) { encoded.append(part); }
        }
        return encoded.toString();
    }

    private static String enc(String value) {
        try { return URLEncoder.encode(value, "UTF-8"); }
        catch (Exception e) { return value; }
    }

    private LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }

    private LinearLayout row() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        return box;
    }

    private TextView text(String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private EditText edit(String hint, int inputType) {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setHint(hint);
        input.setHintTextColor(MUTED);
        input.setTextColor(WHITE);
        input.setTextSize(14);
        input.setInputType(inputType);
        input.setPadding(dp(14), dp(10), dp(14), dp(10));
        input.setBackground(round(PANEL_2, 11));
        return input;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(10);
        b.setAllCaps(false);
        b.setTextColor(primary ? Color.rgb(20, 12, 6) : WHITE);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setPadding(dp(12), dp(7), dp(12), dp(7));
        b.setBackground(round(primary ? ORANGE : PANEL_2, 10));
        return b;
    }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        d.setStroke(dp(1), Color.argb(24, 255, 255, 255));
        return d;
    }

    private void sectionTitle(LinearLayout parent, String title, String count) {
        LinearLayout row = row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading = text(title, 18, WHITE, true);
        row.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(text(count, 9, ORANGE, true));
        row.setPadding(0, dp(16), 0, dp(10));
        parent.addView(row);
    }

    private void space(LinearLayout parent, int height) {
        View spacer = new View(this);
        parent.addView(spacer, new LinearLayout.LayoutParams(1, dp(height)));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void toast(String message) {
        runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        // MediaController owns a separate connection to the playback service.
        // It is not stopped here so audio continues when this screen closes.
    }

    private static final class Album {
        String key = "";
        String name = "Album";
        String artist = "Various Artists";
        String art = "";
        boolean recent;
        final ArrayList<Song> songs = new ArrayList<>();
    }

    private final class Song {
        String path = "";
        String title = "";
        String artist = "Unknown Artist";
        String movie = "Unassigned";
        String art = "";
        String url = "";
        String localPath = "";
        long size;
        boolean recent;

        boolean isSaved() {
            return !localPath.isEmpty() && new File(localPath).isFile();
        }

        File localFile() { return new File(localPath); }

        JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("path", path); o.put("title", title); o.put("artist", artist);
                o.put("movie", movie); o.put("art", art); o.put("url", url);
                o.put("localPath", localPath); o.put("size", size); o.put("recent", recent);
            } catch (Exception ignored) {}
            return o;
        }

    }
}
