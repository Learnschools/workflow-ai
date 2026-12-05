package com.workflowai.app;

import android.app.Notification;
import android.content.Context;
import android.os.Build;

/** Small helpers so the app runs on Android 6 (API 23) and newer. */
final class Compat {
    private Compat() {}

    @SuppressWarnings("deprecation")
    static Notification.Builder builder(Context ctx, String channel) {
        if (Build.VERSION.SDK_INT >= 26) return new Notification.Builder(ctx, channel);
        return new Notification.Builder(ctx).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
    }
}
