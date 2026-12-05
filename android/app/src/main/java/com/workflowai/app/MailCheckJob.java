package com.workflowai.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Checks every signed-in mailbox about every 15 minutes, even when the app is
 * closed, and shows a notification for each account that received new mail.
 * Read-only: it only looks at the Inbox and never marks messages as read.
 */
public class MailCheckJob extends JobService {
    static final int JOB_ID = 4201;
    static final String PREFS = "mailcheck";
    static final String CHANNEL = "new_mail";

    /** accountsJson: [{id, address, label, host, port, user, passwordKey, notify}] */
    static void configure(Context ctx, String accountsJson) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        p.edit().putString("accounts", accountsJson == null ? "[]" : accountsJson).apply();
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        boolean any = false;
        try {
            JSONArray a = new JSONArray(accountsJson);
            for (int i = 0; i < a.length(); i++) if (a.getJSONObject(i).optBoolean("notify", true)) any = true;
        } catch (Exception ignored) { }
        if (!any) { js.cancel(JOB_ID); return; }
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, MailCheckJob.class))
                .setPeriodic(15 * 60 * 1000L)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .build();
        js.schedule(job);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try { checkAll(getApplicationContext()); } catch (Exception ignored) { }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    static void checkAll(Context ctx) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray accounts = new JSONArray(p.getString("accounts", "[]"));
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.getJSONObject(i);
            if (!a.optBoolean("notify", true)) continue;
            String id = a.getString("id");
            String pw = SecureStore.get(ctx, a.getString("passwordKey"));
            if (pw == null) continue;
            String cur = p.getString("cursor:" + id, null);
            JSONObject req = new JSONObject();
            req.put("host", a.getString("host"));
            req.put("port", a.optInt("port", 993));
            req.put("user", a.getString("user"));
            req.put("password", pw);
            req.put("inboxOnly", true);
            req.put("light", true);
            boolean first = cur == null;
            req.put("sinceDays", 1);
            req.put("max", first ? 1 : 30);
            if (!first) req.put("cursor", new JSONObject(cur));
            try {
                JSONObject res = ImapReader.fetch(req);
                p.edit().putString("cursor:" + id, res.getJSONObject("cursor").toString()).apply();
                JSONArray msgs = res.getJSONArray("messages");
                if (!first && msgs.length() > 0) notifyNew(ctx, id, a.optString("label", a.optString("address")), a.optString("address"), msgs);
            } catch (Exception ignored) { /* network or auth problem: try again next time */ }
        }
    }

    private static void notifyNew(Context ctx, String accountId, String label, String address, JSONArray msgs) throws Exception {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (android.os.Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "New email", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("New messages in your connected mailboxes");
            nm.createNotificationChannel(ch);
        }
        JSONObject last = msgs.getJSONObject(msgs.length() - 1);
        String from = last.optString("from").replaceAll("\\s*<.*>", "");
        String title = msgs.length() == 1 ? "New email · " + address : msgs.length() + " new emails · " + address;
        Notification.InboxStyle style = new Notification.InboxStyle().setBigContentTitle(title);
        for (int i = Math.max(0, msgs.length() - 5); i < msgs.length(); i++) {
            JSONObject m = msgs.getJSONObject(i);
            style.addLine(m.optString("from").replaceAll("\\s*<.*>", "") + ": " + m.optString("subject"));
        }
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("open", "newmail");
        int nid = 50000 + Math.abs(accountId.hashCode() % 10000);
        PendingIntent pi = PendingIntent.getActivity(ctx, nid, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = Compat.builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.sym_action_email)
                .setContentTitle(title)
                .setContentText(from + ": " + last.optString("subject"))
                .setSubText(label)
                .setStyle(style)
                .setNumber(msgs.length())
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_EMAIL)
                .setContentIntent(pi)
                .build();
        try { nm.notify(nid, n); } catch (SecurityException ignored) { }
    }
}
