package com.designdesk.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.net.URI;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class TaskMonitorService extends Service {
    private static final String STOP = "com.designdesk.mobile.STOP_TASK_MONITOR";
    private static final String CHANNEL = "design-task-monitor";
    private static final int NOTICE = 29;
    private static final long CHECK_SECONDS = 8;
    private final ScheduledExecutorService network = Executors.newSingleThreadScheduledExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private NotificationManager notifications;
    private Monitor monitor;
    private ScheduledFuture<?> pending;
    private boolean closing;

    static Intent watch(Context context, URI origin, String canvasRoute, String task) {
        return new Intent(context, TaskMonitorService.class)
            .putExtra("origin", origin.toString())
            .putExtra("route", canvasRoute + "/tasks/" + task + "/monitor");
    }

    @Override public void onCreate() {
        super.onCreate();
        notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Design task status", NotificationManager.IMPORTANCE_LOW));
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            dismiss();
            return START_NOT_STICKY;
        }
        String origin = intent.getStringExtra("origin");
        String route = intent.getStringExtra("route");
        if (monitor != null && monitor.origin.equals(origin) && monitor.route.equals(route)) return START_NOT_STICKY;
        startForeground(NOTICE, notification("Connecting…"));
        if (closing || !notifications.areNotificationsEnabled()) {
            dismiss();
            return START_NOT_STICKY;
        }
        if (route == null || !route.matches("canvases/[a-f0-9-]{36}/tasks/[a-f0-9-]{36}/monitor") || origin == null) {
            dismiss();
            return START_NOT_STICKY;
        }
        release();
        Monitor active = new Monitor(origin, route);
        monitor = active;
        pending = network.schedule(() -> start(active), 0, TimeUnit.SECONDS);
        return START_NOT_STICKY;
    }

    private void start(Monitor active) {
        try {
            URI origin = DesignDeskClient.origin(active.origin);
            String token = new SessionStore(this).load(origin);
            if (token == null) {
                main.post(() -> finish(active));
                return;
            }
            active.client = new DesignDeskClient(origin, token);
            JSONObject reply = active.client.request(active.route, DesignDeskClient.fields("action", "start"));
            main.post(() -> update(active, reply));
        } catch (Exception failure) {
            main.post(() -> finish(active));
        }
    }

    private void poll(Monitor active) {
        try {
            JSONObject reply = active.client.request(active.route, null);
            main.post(() -> update(active, reply));
        } catch (DesignDeskClient.ApiError failure) {
            if (failure.status == 401 || failure.status == 403 || failure.status == 404) {
                main.post(() -> finish(active));
            } else {
                main.post(() -> retry(active));
            }
        } catch (Exception failure) {
            main.post(() -> retry(active));
        }
    }

    private void update(Monitor active, JSONObject reply) {
        if (active != monitor || closing) return;
        if (!notifications.areNotificationsEnabled() || !reply.optBoolean("active")) {
            dismiss();
            return;
        }
        active.connectionFailures = 0;
        String state = reply.optString("state");
        String message;
        switch (state) {
            case "queued": message = "Waiting for an available runner"; break;
            case "running": message = "Design in progress"; break;
            default: message = "Waiting for the next status update";
        }
        notifications.notify(NOTICE, notification(message));
        schedule(active);
    }

    private void retry(Monitor active) {
        if (active != monitor || closing) return;
        if (++active.connectionFailures >= 4 || !notifications.areNotificationsEnabled()) {
            dismiss();
            return;
        }
        notifications.notify(NOTICE, notification("Reconnecting…"));
        schedule(active);
    }

    private void schedule(Monitor active) {
        pending = network.schedule(() -> poll(active), CHECK_SECONDS, TimeUnit.SECONDS);
    }

    private void finish(Monitor expected) {
        if (monitor == expected) dismiss();
    }

    private Notification notification(String text) {
        Intent stop = new Intent(this, TaskMonitorService.class).setAction(STOP);
        PendingIntent action = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setContentTitle("DesignDesk task")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(new Notification.Action.Builder(null, "Stop monitoring", action).build())
            .build();
    }

    private void release() {
        if (pending != null) pending.cancel(false);
        Monitor previous = monitor;
        monitor = null;
        if (previous != null) network.submit(() -> {
            if (previous.client == null) return;
            try {
                previous.client.request(previous.route, DesignDeskClient.fields("action", "stop"));
            } catch (Exception ignored) {
                // Server-side registrations also expire or retire when the session ends.
            }
        });
    }

    private void dismiss() {
        closing = true;
        release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onDestroy() {
        closing = true;
        release();
        network.shutdown();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private static final class Monitor {
        final String origin;
        final String route;
        DesignDeskClient client;
        int connectionFailures;

        Monitor(String origin, String route) {
            this.origin = origin;
            this.route = route;
        }
    }
}
