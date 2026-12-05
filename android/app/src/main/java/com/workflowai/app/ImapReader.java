package com.workflowai.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.util.Date;
import java.util.Properties;

import javax.mail.Address;
import javax.mail.BodyPart;
import javax.mail.FetchProfile;
import javax.mail.Folder;
import javax.mail.Message;
import javax.mail.Multipart;
import javax.mail.Part;
import javax.mail.Session;
import javax.mail.Store;
import javax.mail.UIDFolder;
import javax.mail.internet.InternetAddress;
import javax.mail.internet.MimeMessage;
import javax.mail.search.ComparisonTerm;
import javax.mail.search.ReceivedDateTerm;

import com.sun.mail.imap.IMAPFolder;

/**
 * Read-only IMAP access with an email address and (app) password.
 * Folders are opened READ_ONLY and bodies are fetched with BODY.PEEK, so the
 * app never marks messages as read, moves, deletes or sends anything.
 */
final class ImapReader {
    private ImapReader() { }

    /**
     * req: {host, port, user, password, sinceDays, max, cursor: {"INBOX": {"v": uidValidity, "u": lastUid}, ...}}
     * returns: {address, messages: [...], cursor: {...}}
     */
    static JSONObject fetch(JSONObject req) throws Exception {
        Properties p = new Properties();
        p.put("mail.store.protocol", "imaps");
        p.put("mail.imaps.ssl.enable", "true");
        p.put("mail.imaps.ssl.checkserveridentity", "true");
        p.put("mail.imaps.connectiontimeout", "20000");
        p.put("mail.imaps.timeout", "30000");
        p.put("mail.imaps.peek", "true");
        p.put("mail.imaps.partialfetch", "false");
        Session session = Session.getInstance(p);
        Store store = session.getStore("imaps");
        store.connect(req.getString("host"), req.optInt("port", 993), req.getString("user"), req.getString("password"));
        JSONObject cursorIn = req.optJSONObject("cursor");
        if (cursorIn == null) cursorIn = new JSONObject();
        JSONObject cursorOut = new JSONObject();
        JSONArray out = new JSONArray();
        int max = req.optInt("max", 150);
        long since = System.currentTimeMillis() - req.optInt("sinceDays", 14) * 86400000L;
        try {
            String sent = req.optBoolean("inboxOnly") ? null : findSentFolder(store);
            String[] names = sent != null && !req.optBoolean("inboxOnly") ? new String[]{"INBOX", sent} : new String[]{"INBOX"};
            for (String name : names) {
                Folder f = store.getFolder(name);
                if (!f.exists()) continue;
                f.open(Folder.READ_ONLY);
                try {
                    UIDFolder uf = (UIDFolder) f;
                    long validity = uf.getUIDValidity();
                    JSONObject prev = cursorIn.optJSONObject(name);
                    Message[] msgs;
                    if (prev != null && prev.optLong("v") == validity) {
                        msgs = uf.getMessagesByUID(prev.optLong("u") + 1, UIDFolder.LASTUID);
                    } else {
                        msgs = f.search(new ReceivedDateTerm(ComparisonTerm.GE, new Date(since)));
                    }
                    FetchProfile fp = new FetchProfile();
                    fp.add(FetchProfile.Item.ENVELOPE);
                    fp.add(UIDFolder.FetchProfileItem.UID);
                    f.fetch(msgs, fp);
                    long lastUid = prev != null && prev.optLong("v") == validity ? prev.optLong("u") : 0;
                    int start = Math.max(0, msgs.length - max);
                    for (int i = start; i < msgs.length; i++) {
                        Message m = msgs[i];
                        long uid = uf.getUID(m);
                        if (prev != null && prev.optLong("v") == validity && uid <= prev.optLong("u")) continue;
                        lastUid = Math.max(lastUid, uid);
                        out.put(req.optBoolean("light") ? light(m) : toJson(m, name, uid));
                    }
                    if (msgs.length == 0 && prev != null && prev.optLong("v") == validity) lastUid = prev.optLong("u");
                    JSONObject c = new JSONObject();
                    c.put("v", validity);
                    c.put("u", lastUid);
                    cursorOut.put(name, c);
                } finally {
                    f.close(false);
                }
            }
        } finally {
            store.close();
        }
        JSONObject res = new JSONObject();
        res.put("messages", out);
        res.put("cursor", cursorOut);
        return res;
    }

    private static JSONObject light(Message m) throws Exception {
        JSONObject o = new JSONObject();
        o.put("from", addr(m.getFrom()));
        o.put("subject", m.getSubject() == null ? "" : m.getSubject());
        return o;
    }

    private static String findSentFolder(Store store) {
        try {
            for (Folder f : store.getDefaultFolder().list("*")) {
                if (f instanceof IMAPFolder) {
                    for (String a : ((IMAPFolder) f).getAttributes()) if ("\\Sent".equalsIgnoreCase(a)) return f.getFullName();
                }
            }
            for (String n : new String[]{"[Gmail]/Sent Mail", "Sent", "Sent Items", "Sent Messages", "INBOX.Sent"}) {
                if (store.getFolder(n).exists()) return n;
            }
        } catch (Exception ignored) { }
        return null;
    }

    private static JSONObject toJson(Message m, String folder, long uid) throws Exception {
        JSONObject o = new JSONObject();
        String msgId = m instanceof MimeMessage ? ((MimeMessage) m).getMessageID() : null;
        o.put("providerId", msgId != null ? msgId : folder + ":" + uid);
        o.put("folder", folder);
        o.put("from", addr(m.getFrom()));
        o.put("to", addrs(m.getRecipients(Message.RecipientType.TO)));
        o.put("cc", addrs(m.getRecipients(Message.RecipientType.CC)));
        Date d = m.getReceivedDate() != null ? m.getReceivedDate() : m.getSentDate();
        o.put("date", d != null ? d.getTime() : System.currentTimeMillis());
        o.put("subject", m.getSubject() == null ? "" : m.getSubject());
        // Thread key: the first Message-ID in References, else In-Reply-To, else this message.
        String[] refs = m.getHeader("References");
        String[] irt = m.getHeader("In-Reply-To");
        String thread = null;
        if (refs != null && refs.length > 0 && refs[0].trim().length() > 0) thread = refs[0].trim().split("\\s+")[0];
        else if (irt != null && irt.length > 0) thread = irt[0].trim();
        else thread = msgId;
        o.put("threadKey", thread);
        StringBuilder text = new StringBuilder();
        StringBuilder html = new StringBuilder();
        JSONArray att = new JSONArray();
        walk(m, text, html, att, 0);
        String body = text.length() > 0 ? text.toString() : html.toString();
        if (body.length() > 20000) body = body.substring(0, 20000);
        o.put("body", body);
        o.put("attachments", att);
        return o;
    }

    private static void walk(Part p, StringBuilder text, StringBuilder html, JSONArray att, int depth) throws Exception {
        if (depth > 8) return;
        String disp = p.getDisposition();
        if (p.getFileName() != null && (Part.ATTACHMENT.equalsIgnoreCase(disp) || !p.isMimeType("text/*"))) {
            JSONObject a = new JSONObject();
            a.put("name", p.getFileName());
            a.put("size", Math.max(0, p.getSize()));
            a.put("mime", p.getContentType().split(";")[0]);
            att.put(a);
            return;
        }
        if (p.isMimeType("text/plain") && text.length() == 0) {
            text.append(asString(p.getContent()));
        } else if (p.isMimeType("text/html") && html.length() == 0) {
            html.append(asString(p.getContent()));
        } else if (p.isMimeType("multipart/*")) {
            Multipart mp = (Multipart) p.getContent();
            for (int i = 0; i < mp.getCount(); i++) {
                BodyPart bp = mp.getBodyPart(i);
                walk(bp, text, html, att, depth + 1);
            }
        } else if (p.isMimeType("message/rfc822")) {
            walk((Part) p.getContent(), text, html, att, depth + 1);
        }
    }

    private static String asString(Object c) throws Exception {
        if (c instanceof String) return (String) c;
        if (c instanceof InputStream) return MainActivity.readAll((InputStream) c);
        return "";
    }

    private static String addr(Address[] a) {
        return a == null || a.length == 0 ? "" : fmt(a[0]);
    }

    private static JSONArray addrs(Address[] a) {
        JSONArray arr = new JSONArray();
        if (a != null) for (Address x : a) arr.put(fmt(x));
        return arr;
    }

    private static String fmt(Address a) {
        if (a instanceof InternetAddress) {
            InternetAddress ia = (InternetAddress) a;
            return ia.getPersonal() != null ? ia.getPersonal() + " <" + ia.getAddress() + ">" : ia.getAddress();
        }
        return a.toString();
    }
}
