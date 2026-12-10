package com.msmimusic.player;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.util.Base64;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceResponse;
import androidx.webkit.WebViewAssetLoader;
import androidx.core.app.NotificationCompat;
import androidx.media.session.MediaButtonReceiver;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;

import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String HOME_URL = "https://msmi-music.vercel.app/index.html";
    private static final String WEBSITE_HOST = "msmi-music.vercel.app";
    private static final String APP_VERSION = "2.1.0";

    // Local fallback used only if the website's SVG logo cannot be loaded.
    private static final String FALLBACK_LOGO_SVG =
            "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'>" +
            "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>" +
            "<stop offset='0' stop-color='#ff8a35'/><stop offset='.48' stop-color='#e9478e'/>" +
            "<stop offset='1' stop-color='#7137d8'/></linearGradient></defs>" +
            "<rect x='12' y='12' width='488' height='488' rx='112' fill='#160d25'/>" +
            "<rect x='24' y='24' width='464' height='464' rx='104' fill='url(#g)'/>" +
            "<path d='M106 368V132h74l76 106 76-106h74v236h-76V253l-74 103-74-103v115z' fill='white'/>" +
            "<g fill='white' opacity='.8'><rect x='164' y='407' width='18' height='24' rx='9'/>" +
            "<rect x='197' y='394' width='18' height='37' rx='9'/><rect x='230' y='382' width='18' height='49' rx='9'/>" +
            "<rect x='263' y='394' width='18' height='37' rx='9'/><rect x='296' y='407' width='18' height='24' rx='9'/></g></svg>";

    private WebView webView;
    private View offlinePanel;
    private TextView offlineMessage;
    private WebViewAssetLoader assetLoader;
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private ValueCallback<Uri[]> fileChooserCallback;
    private MediaSessionCompat mediaSession;
    private NotificationManager notificationManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static final String MEDIA_CHANNEL = "msmi_music_playback";
    private static final int MEDIA_NOTIFICATION_ID = 7310;
    private String mediaTitle = "MSMI MUSIC";
    private String mediaArtist = "Choose a track to begin";
    private String mediaAlbum = "MSMI MUSIC";
    private boolean mediaPlaying = false;

    @SuppressLint({"SetJavaScriptEnabled", "InlinedApi"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(9, 7, 20));
        getWindow().setNavigationBarColor(Color.rgb(9, 7, 20));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
        }

        setContentView(R.layout.activity_main);
        applySystemBarInsets();

        webView = findViewById(R.id.web_view);
        setupMediaSession();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7311);
        }
        webView.addJavascriptInterface(new AndroidMediaBridge(), "MSMIMedia");
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        offlinePanel = findViewById(R.id.offline_panel);
        offlineMessage = findViewById(R.id.offline_message);

        // Load the login-free Discover web player from this APK's bundled assets.
        // Music and lyrics are streamed from their public online sources.
        assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(WEBSITE_HOST)
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        Button retryButton = findViewById(R.id.retry_button);
        retryButton.setOnClickListener(view -> {
            offlinePanel.setVisibility(View.GONE);
            webView.loadUrl(HOME_URL);
        });

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadsImagesAutomatically(true);
        settings.setBlockNetworkImage(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setDefaultTextEncodingName("UTF-8");
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // The bundled page uses the WebView media element for streaming and a
        // WebAudio EQ/analyser graph for studio clarity and the live spectrum.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " MSMIMUSICAndroid/" + APP_VERSION);
        settings.setSupportMultipleWindows(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES);
        }

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams fileChooserParams) {
                if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
                fileChooserCallback = callback;
                try {
                    Intent chooserIntent = fileChooserParams.createIntent();
                    startActivityForResult(chooserIntent, FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (ActivityNotFoundException exception) {
                    fileChooserCallback = null;
                    Toast.makeText(MainActivity.this, "No file picker is available on this device.", Toast.LENGTH_LONG).show();
                    return false;
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                android.util.Log.d("MSMIMUSIC-WebView",
                        message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url));
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
                return assetLoader.shouldInterceptRequest(Uri.parse(url));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                offlinePanel.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                installLocalLogoFallback(view);
                refreshAndroidWebAssets(view);
                handleMediaIntent(getIntent());
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    showOfflineMessage("MSMIMUSIC could not connect. Check your internet connection and try again.");
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            android.webkit.WebResourceResponse response) {
                int status = response != null ? response.getStatusCode() : -1;
                android.util.Log.w("MSMIMUSIC-WebView",
                        "HTTP " + status + " while loading " + request.getUrl());
                if (request.isForMainFrame() && status >= 400) {
                    showOfflineMessage("MSMIMUSIC could not load the website (HTTP " + status + "). Please retry.");
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Never bypass certificate errors.
                handler.cancel();
                showOfflineMessage("A secure connection could not be established. Please try again later.");
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimetype, long contentLength) {
                startDownload(url, userAgent, contentDisposition, mimetype);
            }
        });

        webView.setBackgroundColor(Color.rgb(9, 7, 20));
        webView.loadUrl(HOME_URL);
    }


    private void setupMediaSession() {
        notificationManager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                    MEDIA_CHANNEL, "Music playback", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Playback controls for MSMI MUSIC");
            channel.setShowBadge(false);
            notificationManager.createNotificationChannel(channel);
        }
        mediaSession = new MediaSessionCompat(this, "MSMIMUSIC");
        mediaSession.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() { runPlayerCommand("togglePlay"); }
            @Override public void onPause() { runPlayerCommand("pause"); }
            @Override public void onSkipToNext() { runPlayerCommand("nextTrack"); }
            @Override public void onSkipToPrevious() { runPlayerCommand("previousTrack"); }
            @Override public void onSeekTo(long position) {
                runPlayerCommand("seekTo", String.valueOf(position / 1000.0));
            }
        });
        mediaSession.setActive(true);
    }

    private void runPlayerCommand(String command) { runPlayerCommand(command, null); }
    private void runPlayerCommand(String command, String value) {
        if (webView == null) return;
        String script;
        if ("pause".equals(command)) script = "document.getElementById('audio-player')?.pause()";
        else if ("togglePlay".equals(command)) script = "window.MSMI_ANDROID_MEDIA && window.MSMI_ANDROID_MEDIA.togglePlay()";
        else if ("nextTrack".equals(command)) script = "window.MSMI_ANDROID_MEDIA && window.MSMI_ANDROID_MEDIA.nextTrack()";
        else if ("previousTrack".equals(command)) script = "window.MSMI_ANDROID_MEDIA && window.MSMI_ANDROID_MEDIA.previousTrack()";
        else script = "window.MSMI_ANDROID_MEDIA && window.MSMI_ANDROID_MEDIA.seekTo(" + value + ")";
        mainHandler.post(() -> webView.evaluateJavascript(script, null));
    }

    private void updateMediaNotification() {
        if (mediaSession == null || notificationManager == null) return;
        long actions = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_SEEK_TO;
        PlaybackStateCompat state = new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(mediaPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                        PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, mediaPlaying ? 1f : 0f)
                .build();
        mediaSession.setPlaybackState(state);
        mediaSession.setMetadata(new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, mediaTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, mediaArtist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, mediaAlbum)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, 0L)
                .build());

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 10, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent previousIntent = mediaActionIntent("PREVIOUS", 11);
        PendingIntent playIntent = mediaActionIntent("TOGGLE", 12);
        PendingIntent nextIntent = mediaActionIntent("NEXT", 13);

        Notification notification = new NotificationCompat.Builder(this, MEDIA_CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(mediaTitle)
                .setContentText(mediaArtist)
                .setSubText(mediaAlbum)
                .setContentIntent(contentIntent)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true)
                .setOngoing(mediaPlaying)
                .addAction(new NotificationCompat.Action(android.R.drawable.ic_media_previous, "Previous", previousIntent))
                .addAction(new NotificationCompat.Action(mediaPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        mediaPlaying ? "Pause" : "Play", playIntent))
                .addAction(new NotificationCompat.Action(android.R.drawable.ic_media_next, "Next", nextIntent))
                .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                        .setMediaSession(mediaSession.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2))
                .build();
        notificationManager.notify(MEDIA_NOTIFICATION_ID, notification);
        MusicPlayerWidgetProvider.updateAll(this, mediaTitle, mediaArtist, mediaPlaying);
    }

    private PendingIntent mediaActionIntent(String action, int requestCode) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction("com.msmimusic.player.MEDIA_" + action);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private class AndroidMediaBridge {
        @JavascriptInterface public void updateMetadata(String title, String artist, String album, String artworkUrl) {
            mainHandler.post(() -> {
                mediaTitle = title == null ? "MSMI MUSIC" : title;
                mediaArtist = artist == null ? "Unknown Artist" : artist;
                mediaAlbum = album == null ? "MSMI MUSIC" : album;
                updateMediaNotification();
            });
        }
        @JavascriptInterface public void updatePlayback(boolean playing, double position, double duration) {
            mainHandler.post(() -> {
                mediaPlaying = playing;
                updateMediaNotification();
            });
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleMediaIntent(intent);
    }

    private void handleMediaIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        switch (intent.getAction()) {
            case "com.msmimusic.player.MEDIA_PREVIOUS": runPlayerCommand("previousTrack"); break;
            case "com.msmimusic.player.MEDIA_NEXT": runPlayerCommand("nextTrack"); break;
            case "com.msmimusic.player.MEDIA_TOGGLE":
            case MusicPlayerWidgetProvider.ACTION_PLAY: runPlayerCommand("togglePlay"); break;
            case MusicPlayerWidgetProvider.ACTION_PREVIOUS: runPlayerCommand("previousTrack"); break;
            case MusicPlayerWidgetProvider.ACTION_NEXT: runPlayerCommand("nextTrack"); break;
            default: break;
        }
        setIntent(new Intent(this, MainActivity.class));
    }

    private void installLocalLogoFallback(WebView view) {
        String encoded = Base64.encodeToString(
                FALLBACK_LOGO_SVG.getBytes(StandardCharsets.UTF_8),
                Base64.NO_WRAP
        );
        String script =
                "(function() {" +
                "var fallback='data:image/svg+xml;base64," + encoded + "';" +
                "var apply=function(root) {" +
                "var scope=root&&root.querySelectorAll?root:document;" +
                "scope.querySelectorAll('img').forEach(function(img) {" +
                "var source=img.getAttribute('src')||'';" +
                "if(source.indexOf('msmi-logo.svg')===-1) return;" +
                "img.onerror=null;" +
                "if(img.src!==fallback) img.src=fallback;" +
                "});" +
                "};" +
                "apply(document);" +
                "if(window.MutationObserver && document.documentElement) {" +
                "var observer=new MutationObserver(function(){apply(document);});" +
                "observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});" +
                "}" +
                "})();";
        view.evaluateJavascript(script, null);
    }

    // Remove an old remote service-worker shell once after APK updates.
    // IndexedDB is preserved so explicit offline song downloads stay saved.
    private void refreshAndroidWebAssets(WebView view) {
        String script =
                "(function() {" +
                "var key='msmi-android-assets-" + APP_VERSION + "';" +
                "try { if(localStorage.getItem(key)) return; localStorage.setItem(key,'1'); }" +
                "catch(e) { return; }" +
                "var jobs=[];" +
                "if(window.caches && caches.keys) {" +
                "jobs.push(caches.keys().then(function(keys) {" +
                "return Promise.all(keys.filter(function(name){return name.indexOf('msmimusic-')===0;})" +
                ".map(function(name){return caches.delete(name);}));" +
                "}));" +
                "}" +
                "if(navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {" +
                "jobs.push(navigator.serviceWorker.getRegistrations().then(function(registrations) {" +
                "return Promise.all(registrations.map(function(registration){return registration.unregister();}));" +
                "}));" +
                "}" +
                "Promise.all(jobs).then(function(){window.location.reload();})" +
                ".catch(function(){window.location.reload();});" +
                "})();";
        view.evaluateJavascript(script, null);
    }

    private void applySystemBarInsets() {
        final View root = findViewById(R.id.root_container);
        if (root == null) return;

        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int left;
            int top;
            int right;
            int bottom;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                left = bars.left;
                top = bars.top;
                right = bars.right;
                bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }

            view.setPadding(left, top, right, bottom);
            return insets;
        });
        root.requestApplyInsets();
    }

    private boolean handleNavigation(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();

        if ("https".equals(scheme) && WEBSITE_HOST.equals(host)) {
            return false;
        }

        if ("http".equals(scheme) || "https".equals(scheme)
                || "mailto".equals(scheme) || "tel".equals(scheme)) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                startActivity(intent);
            } catch (ActivityNotFoundException exception) {
                Toast.makeText(this, "No app is available to open this link.", Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        return true;
    }

    private void startDownload(String url, String userAgent, String contentDisposition, String mimeType) {
        if (!(url.startsWith("https://") || url.startsWith("http://"))) {
            Toast.makeText(this, "This download link is not supported.", Toast.LENGTH_LONG).show();
            return;
        }

        try {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            if (fileName == null || fileName.trim().isEmpty()) {
                fileName = "MSMIMUSIC-download";
            }

            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle(fileName);
            request.setDescription("Downloading from MSMIMUSIC");
            request.setMimeType(mimeType);
            request.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
            );
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);

            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null && !cookies.isEmpty()) {
                request.addRequestHeader("Cookie", cookies);
            }
            if (userAgent != null && !userAgent.isEmpty()) {
                request.addRequestHeader("User-Agent", userAgent);
            }

            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (manager == null) {
                throw new IllegalStateException("Android download service is unavailable.");
            }
            manager.enqueue(request);
            Toast.makeText(this, "Download started. Check your notifications.", Toast.LENGTH_LONG).show();
        } catch (Exception exception) {
            Toast.makeText(this, "Could not start download: " + exception.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void showOfflineMessage(String message) {
        offlineMessage.setText(message);
        offlinePanel.setVisibility(View.VISIBLE);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }

        new AlertDialog.Builder(this)
                .setTitle("Exit MSMIMUSIC?")
                .setMessage("Do you want to close the music player?")
                .setNegativeButton("CANCEL", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("EXIT", (dialog, which) -> finish())
                .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (fileChooserCallback != null) {
                Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                fileChooserCallback.onReceiveValue(results);
                fileChooserCallback = null;
            }
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        super.onDestroy();
    }
}
