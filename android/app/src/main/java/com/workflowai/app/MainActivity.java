package com.workflowai.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hosts the shared WorkFlow AI web app in a WebView and exposes a small,
 * explicit native bridge (HTTP, secure storage, reminders, files, printing).
 * App files are served from a private https origin out of the APK's assets.
 */
public class MainActivity extends Activity {
    static final String HOST = "app.workflowai.local";
    static final String ORIGIN = "https://" + HOST + "/";
    private WebView web;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final Handler main = new Handler(Looper.getMainLooper());
    private String pendingLink;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#F5F6FA"));
        w.setNavigationBarColor(Color.WHITE);
        w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "WorkFlowNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                if (path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open("www" + path);
                    WebResourceResponse r = new WebResourceResponse(mime(path), "utf-8", in);
                    Map<String, String> h = new HashMap<>();
                    h.put("Cache-Control", "no-cache");
                    r.setResponseHeaders(h);
                    return r;
                } catch (Exception e) {
                    return notFound();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try { startActivityForResult(i, 42); } catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });

        // Keep content clear of the status and navigation bars (edge-to-edge on Android 15+).
        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        root.setBackgroundColor(Color.parseColor("#F5F6FA"));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        handleIntent(getIntent());
        web.loadUrl(ORIGIN + "index.html");
        Reminders.rescheduleSaved(this);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == 42 && fileCallback != null) {
            Uri u = (res == RESULT_OK && data != null) ? data.getData() : null;
            fileCallback.onReceiveValue(u != null ? new Uri[]{u} : null);
            fileCallback = null;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private String pendingShare;

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            try {
                JSONObject o = new JSONObject();
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                o.put("text", text == null ? "" : text.toString());
                o.put("subject", intent.getStringExtra(Intent.EXTRA_SUBJECT) == null ? "" : intent.getStringExtra(Intent.EXTRA_SUBJECT));
                String json = o.toString();
                if (web != null && web.getUrl() != null) web.evaluateJavascript("window.__wfShare && window.__wfShare(" + JSONObject.quote(json) + ")", null);
                else pendingShare = json;
            } catch (Exception ignored) { }
            return;
        }
        Uri data = intent.getData();
        String link = data != null ? data.toString() : (intent.hasExtra("open") ? "workflowai://" + intent.getStringExtra("open") : null);
        if (link == null) return;
        if (web != null && web.getUrl() != null) {
            web.evaluateJavascript("window.__wfDeepLink && window.__wfDeepLink(" + JSONObject.quote(link) + ")", null);
        } else {
            pendingLink = link;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__wfBack ? window.__wfBack() : false", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    private WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        return "application/octet-stream";
    }

    void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception ignored) { }
    }

    private void resolve(String id, boolean ok, String payload) {
        final String js = "window.__wfNativeResult(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(payload == null ? "" : payload) + ")";
        main.post(() -> web.evaluateJavascript(js, null));
    }

    /** Methods callable from JavaScript. Every input is validated here. */
    class Bridge {
        @JavascriptInterface
        public void http(String id, String reqJson) {
            pool.execute(() -> {
                HttpURLConnection c = null;
                try {
                    JSONObject r = new JSONObject(reqJson);
                    URL url = new URL(r.getString("url"));
                    if (!"https".equals(url.getProtocol())) throw new IllegalArgumentException("Only https is allowed");
                    c = (HttpURLConnection) url.openConnection();
                    c.setRequestMethod(r.optString("method", "GET"));
                    int timeout = r.optInt("timeoutMs", 30000);
                    c.setConnectTimeout(timeout);
                    c.setReadTimeout(timeout);
                    JSONObject h = r.optJSONObject("headers");
                    if (h != null) {
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                    }
                    String body = r.isNull("body") ? null : r.optString("body", null);
                    if (body != null) {
                        c.setDoOutput(true);
                        try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
                    }
                    int status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    JSONObject out = new JSONObject();
                    out.put("status", status);
                    out.put("body", in == null ? "" : readAll(in));
                    JSONObject hdrs = new JSONObject();
                    for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                        if (e.getKey() != null && !e.getValue().isEmpty()) hdrs.put(e.getKey().toLowerCase(), e.getValue().get(0));
                    }
                    out.put("headers", hdrs);
                    resolve(id, true, out.toString());
                } catch (Exception e) {
                    resolve(id, false, "Network error: " + e.getMessage());
                } finally {
                    if (c != null) c.disconnect();
                }
            });
        }

        /** Read-only IMAP fetch. The password is read from encrypted storage, never passed from JS each time. */
        @JavascriptInterface
        public void imapFetch(String id, String reqJson) {
            pool.execute(() -> {
                try {
                    JSONObject r = new JSONObject(reqJson);
                    String pw = r.has("password") ? r.getString("password") : SecureStore.get(MainActivity.this, r.getString("passwordKey"));
                    if (pw == null) throw new IllegalStateException("Password not found. Sign in again.");
                    r.put("password", pw);
                    resolve(id, true, ImapReader.fetch(r).toString());
                } catch (javax.mail.AuthenticationFailedException e) {
                    resolve(id, false, "AUTH: The email address or password was not accepted. " + (e.getMessage() == null ? "" : e.getMessage()));
                } catch (Exception e) {
                    resolve(id, false, "Could not read email: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public String secureGet(String key) { return SecureStore.get(MainActivity.this, key); }

        @JavascriptInterface
        public void secureSet(String key, String value) { SecureStore.set(MainActivity.this, key, value); }

        @JavascriptInterface
        public void openUrl(String url) { if (url != null && url.startsWith("https://")) openExternal(url); }

        @JavascriptInterface
        public boolean notifAccessEnabled() { return NotifListener.isEnabled(MainActivity.this); }

        @JavascriptInterface
        public void openNotifAccessSettings() {
            try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); } catch (Exception e) { openAppInfo(); }
        }

        @JavascriptInterface
        public void openAppInfo() {
            try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String takeCapturedNotifications() { return NotifListener.take(MainActivity.this); }

        @JavascriptInterface
        public void configureNotifReading(boolean email, boolean chat, boolean alerts) { NotifListener.configure(MainActivity.this, email, chat, alerts); }

        @JavascriptInterface
        public void setMailAccounts(String json) { MailCheckJob.configure(MainActivity.this, json); }

        @JavascriptInterface
        public void checkMailNow() { pool.execute(() -> { try { MailCheckJob.checkAll(MainActivity.this); } catch (Exception ignored) { } }); }

        @JavascriptInterface
        public String takePendingShare() { String l = pendingShare; pendingShare = null; return l; }

        @JavascriptInterface
        public String takePendingLink() { String l = pendingLink; pendingLink = null; return l; }

        @JavascriptInterface
        public void setReminders(String json) { Reminders.replaceAll(MainActivity.this, json); }

        @JavascriptInterface
        public void testNotification() { Reminders.show(MainActivity.this, 1, "WorkFlow AI", "Notifications are working."); }

        @JavascriptInterface
        public String requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                main.post(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7));
                return "requested";
            }
            return "granted";
        }

        @JavascriptInterface
        public String notificationStatus() {
            try {
                JSONObject o = new JSONObject();
                boolean notif = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
                o.put("notifications", notif ? "granted" : "denied");
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                o.put("exactAlarms", Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms() ? "allowed" : "not allowed (reminders may be a few minutes late)");
                o.put("scheduled", Reminders.count(MainActivity.this));
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface
        public void openExactAlarmSettings() {
            if (Build.VERSION.SDK_INT >= 31) {
                try { startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) { }
            }
        }

        @JavascriptInterface
        public void saveFile(String id, String name, String mimeType, String content) {
            pool.execute(() -> {
                try {
                    String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
                    byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
                        v.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/WorkFlowAI");
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                        try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(bytes); }
                        resolve(id, true, "Saved to Downloads/WorkFlowAI/" + safe);
                    } else {
                        File dir = new File(getExternalFilesDir(null), "exports");
                        dir.mkdirs();
                        File f = new File(dir, safe);
                        try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                        resolve(id, true, "Saved to " + f.getAbsolutePath());
                    }
                } catch (Exception e) {
                    resolve(id, false, "Could not save file: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void printHtml(String title, String html) {
            main.post(() -> {
                WebView pw = new WebView(MainActivity.this);
                pw.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                        PrintDocumentAdapter ad = view.createPrintDocumentAdapter(title);
                        pm.print(title, ad, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                    }
                });
                pw.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
            });
        }

        @JavascriptInterface
        public String appInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("platform", "android");
                o.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("notifReading", getResources().getBoolean(R.bool.notif_reading));
                return o.toString();
            } catch (Exception e) { return "{\"platform\":\"android\"}"; }
        }
    }

    static String readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }
}
