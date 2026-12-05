package com.workflowai.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Reads notifications posted by email apps (and, if the user enables them,
 * messaging apps) so WorkFlow AI can find tasks without any email login.
 * Captured items are queued on the device until the app opens and analyses them.
 * Nothing is sent anywhere, and notifications are never dismissed or changed.
 */
public class NotifListener extends NotificationListenerService {
    static final String PREFS = "notif_capture";
    static final String CHANNEL = "tasks_spotted";

    static final String[] EMAIL_APPS = {
            "com.yahoo.mobile.client.android.mail", "com.google.android.gm", "com.microsoft.office.outlook",
            "com.samsung.android.email.provider", "com.android.email", "com.google.android.email", "com.huawei.email",
            "ch.protonmail.android", "com.easilydo.mail", "me.bluemail.mail", "com.zoho.mail", "com.fsck.k9",
            "com.netease.mail", "com.mail.mobile.android.mail", "de.gmx.mobile.android.mail", "com.aol.mobile.aolapp",
            "com.readdle.spark", "com.microsoft.office.outlook.lite", "com.motorola.email", "com.vivo.email", "com.oneplus.email", "com.coloros.email",
    };
    static final String[] CHAT_APPS = {
            "com.whatsapp", "com.whatsapp.w4b", "com.microsoft.teams", "com.Slack", "org.telegram.messenger",
            "com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.mms",
    };
    private static final Pattern TASKY = Pattern.compile("\\b(please|kindly|can you|could you|deadline|due|by (mon|tues|wednes|thurs|fri|satur|sun)day|by tomorrow|asap|urgent|submit|approve|review|meeting|reminder)\\b", Pattern.CASE_INSENSITIVE);

    static boolean isEnabled(Context ctx) {
        String flat = Settings.Secure.getString(ctx.getContentResolver(), "enabled_notification_listeners");
        return flat != null && flat.contains(new ComponentName(ctx, NotifListener.class).flattenToString());
    }

    private boolean allowed(String pkg) {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        for (String s : EMAIL_APPS) if (s.equals(pkg)) return p.getBoolean("email", true);
        for (String s : CHAT_APPS) if (s.equals(pkg)) return p.getBoolean("chat", false);
        return false;
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg.equals(getPackageName()) || !allowed(pkg)) return;
            Notification n = sbn.getNotification();
            if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return; // the individual messages arrive separately
            if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;  // "syncing", "sending" etc.
            Bundle x = n.extras;
            String title = str(x.getCharSequence(Notification.EXTRA_TITLE));
            String text = str(x.getCharSequence(Notification.EXTRA_TEXT));
            String big = str(x.getCharSequence(Notification.EXTRA_BIG_TEXT));
            String sub = str(x.getCharSequence(Notification.EXTRA_SUB_TEXT));
            String conv = str(x.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));
            if (title.isEmpty() && text.isEmpty()) return;
            String body = big.length() >= text.length() ? big : text;
            String app;
            try { app = getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString(); } catch (Exception e) { app = pkg; }

            JSONObject item = new JSONObject();
            String key = pkg + "|" + title + "|" + body;
            String hash = Integer.toHexString(key.hashCode());
            SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
            String seen = p.getString("seen", "");
            if (seen.contains(hash)) return;
            item.put("id", hash + "-" + sbn.getPostTime());
            item.put("pkg", pkg);
            item.put("app", app);
            item.put("account", sub);
            item.put("title", title);
            item.put("text", text);
            item.put("body", body);
            item.put("conversation", conv);
            item.put("time", sbn.getPostTime());
            item.put("kind", isChat(pkg) ? "chat" : "email");
            synchronized (NotifListener.class) {
                JSONArray q = new JSONArray(p.getString("queue", "[]"));
                q.put(item);
                while (q.length() > 300) q.remove(0);
                String newSeen = (hash + "," + seen);
                if (newSeen.length() > 6000) newSeen = newSeen.substring(0, 6000);
                p.edit().putString("queue", q.toString()).putString("seen", newSeen).apply();
            }
            if (p.getBoolean("alerts", true) && TASKY.matcher(title + " " + body).find()) spotted(app, title, text.isEmpty() ? body : text, hash);
        } catch (Exception ignored) { }
    }

    private static boolean isChat(String pkg) { for (String s : CHAT_APPS) if (s.equals(pkg)) return true; return false; }

    private void spotted(String app, String from, String what, String hash) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (android.os.Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Possible tasks", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("A new message looks like it contains a task or deadline");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("open", "captured");
        PendingIntent pi = PendingIntent.getActivity(this, 7001, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = Compat.builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_agenda)
                .setContentTitle("Possible task from " + from)
                .setContentText(what)
                .setSubText(app)
                .setStyle(new Notification.BigTextStyle().bigText(what))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        try { nm.notify(60000 + Math.abs(hash.hashCode() % 5000), n); } catch (SecurityException ignored) { }
    }

    private static String str(CharSequence c) { return c == null ? "" : c.toString().trim(); }

    /** Returns and clears the queue. */
    static synchronized String take(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String q = p.getString("queue", "[]");
        p.edit().putString("queue", "[]").apply();
        return q;
    }

    static void configure(Context ctx, boolean email, boolean chat, boolean alerts) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("email", email).putBoolean("chat", chat).putBoolean("alerts", alerts).apply();
    }

    static String lower(String s) { return s.toLowerCase(Locale.ROOT); }
}
