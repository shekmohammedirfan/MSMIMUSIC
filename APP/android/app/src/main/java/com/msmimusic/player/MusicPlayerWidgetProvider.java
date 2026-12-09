package com.msmimusic.player;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public class MusicPlayerWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_PLAY = "com.msmimusic.player.WIDGET_PLAY";
    public static final String ACTION_PREVIOUS = "com.msmimusic.player.WIDGET_PREVIOUS";
    public static final String ACTION_NEXT = "com.msmimusic.player.WIDGET_NEXT";

    public static void updateAll(Context context, String title, String artist, boolean playing) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, MusicPlayerWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.music_player_widget);
            views.setTextViewText(R.id.widget_song_title, title == null ? "MSMI MUSIC" : title);
            views.setTextViewText(R.id.widget_song_artist, artist == null ? "Choose a track" : artist);
            views.setTextViewText(R.id.widget_play_pause, playing ? "Ⅱ" : "▶");
            views.setOnClickPendingIntent(R.id.widget_previous, action(context, ACTION_PREVIOUS, id * 10 + 1));
            views.setOnClickPendingIntent(R.id.widget_play_pause, action(context, ACTION_PLAY, id * 10 + 2));
            views.setOnClickPendingIntent(R.id.widget_next, action(context, ACTION_NEXT, id * 10 + 3));
            Intent open = new Intent(context, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            views.setOnClickPendingIntent(R.id.widget_open, PendingIntent.getActivity(context, id * 10 + 4,
                    open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            manager.updateAppWidget(id, views);
        }
    }

    private static PendingIntent action(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, MusicPlayerWidgetProvider.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        updateAll(context, "MSMI MUSIC", "Tap to open your music", false);
    }

    @Override public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (ACTION_PLAY.equals(action) || ACTION_PREVIOUS.equals(action) || ACTION_NEXT.equals(action)) {
            Intent launch = new Intent(context, MainActivity.class);
            launch.setAction(action);
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            context.startActivity(launch);
        }
    }
}
