# Setup and deployment guide

The steps below are in order. Steps 1 and 2 get the Android app onto your phone. Steps 3 to 5 switch on
live Gmail, Outlook and OpenAI. Step 6 is the optional cloud backend.

## 1. Create your signing key (once)

Google Play needs every update to be signed with the same key. Keep the file and password safe.

```bash
./scripts/make-keystore.sh            # needs Java (keytool)
keytool -list -v -keystore workflow-ai-release.jks -alias workflowai   # note the SHA-1 line
```

## 2. Build the APK and AAB

### Option A: GitHub Actions (no software to install)
1. Create a **private** GitHub repository and upload this whole folder.
2. In the repository go to **Settings > Secrets and variables > Actions** and add:
   `WF_KEYSTORE_BASE64` (output of `base64 -w0 workflow-ai-release.jks`), `WF_KEYSTORE_PASSWORD`, `WF_KEY_ALIAS` (`workflowai`), `WF_KEY_PASSWORD`.
3. Open **Actions > Build Android APK and AAB > Run workflow**.
4. When it finishes, download the `workflow-ai-android` artifact. It contains:
   - `app-debug.apk`: installs on any phone, for testing.
   - `app-release.apk`: signed with your key, for installing directly.
   - `app-release.aab`: signed bundle for Google Play.

Without the secrets the workflow still builds the debug APK.

### Option B: Android Studio
Open the `android/` folder, let it sync, then **Build > Generate Signed Bundle / APK**. The build copies `web/` into the app automatically.

### Installing on a phone
Copy the APK to the phone, open it and allow "Install unknown apps" for your file manager. On first launch allow
notifications. On Android 12 and newer, open **Settings in the app > Allow exact alarms** so reminders fire on the minute.
Some phone brands (Xiaomi, Huawei, Oppo, Samsung power saving) also need battery optimisation turned off for WorkFlow AI.

## 3. Gmail (Google Cloud, free)

1. Go to https://console.cloud.google.com, create a project called "WorkFlow AI".
2. **APIs & Services > Library**: enable the **Gmail API**.
3. **OAuth consent screen**: choose *External*, fill in the app name and your email, add the scope
   `https://www.googleapis.com/auth/gmail.readonly`, and add your own Gmail address under **Test users**.
4. **Credentials > Create credentials > OAuth client ID > Android**:
   package name `com.workflowai.organizer`, SHA-1 from step 1 (and the debug SHA-1 if you test the debug APK:
   `keytool -list -v -keystore ~/.android/debug.keystore -storepass android`).
   Open the new client, expand **Advanced settings** and turn on **Enable custom URI scheme**.
5. Copy the client ID into **WorkFlow AI > Settings > Google OAuth client ID**, save, then tap **Connect Gmail**.
6. For the web version, also create a **Web application** client with your site address as an authorised JavaScript origin, and paste it into *Google web client ID*.

Notes: `gmail.readonly` is a restricted scope. While the app is in *Testing* mode only listed test users can sign
in and Google asks you to sign in again every 7 days. Publishing for other people requires Google's verification
and a security assessment.

## 4. Outlook / Microsoft 365 (Microsoft Entra, free)

1. Go to https://entra.microsoft.com > **App registrations > New registration**.
2. Name "WorkFlow AI". Supported accounts: *Accounts in any organisational directory and personal Microsoft accounts*
   (or only your organisation).
3. **Authentication > Add a platform > Mobile and desktop applications**, custom redirect URI: `com.workflowai.app://auth`.
   For the web version add a **Single-page application** platform with your site URL.
4. **API permissions**: Microsoft Graph delegated `Mail.Read`, `User.Read`, `offline_access`.
   Work accounts may need an administrator to grant consent.
5. Copy the **Application (client) ID** into **Settings > Microsoft application (client) ID**. Use your tenant ID
   instead of `common` if your organisation requires it. Tap **Connect Outlook**.

## 5. OpenAI (optional, improves extraction)

Create a key at https://platform.openai.com/api-keys, paste it in **Settings > AI analysis**, choose *OpenAI*,
and tap **Test OpenAI key**. Email text is then sent to OpenAI for analysis. The built-in rules engine is used
whenever the AI is switched off or fails, and the app removes any AI deadline that does not appear in the email.

## 6. Stage 2: shared cloud backend (Supabase + Vercel)

Today the app stores data on each device (with backup/restore). For sync across phone, tablet and computer,
background email sync while the phone is off, server push notifications and email reminders:

1. Create a Supabase project, run `supabase/schema.sql` in the SQL editor (verified on PostgreSQL 16 with RLS).
2. Store an encryption key in Supabase Vault for OAuth tokens (`email_account_secrets` is service-role only).
3. Add a scheduled Edge Function (every 5 minutes) that syncs accounts and sends due `reminders` via Firebase
   Cloud Messaging and email. This part is not written yet.
4. Deploy `web/` to Vercel (it is a static site: no build command, output directory `web`).

## What I need from you to finish

| Item | Why |
|---|---|
| A GitHub account (or Android Studio on a computer) | To build the APK and AAB with Google's official tools |
| Google OAuth Android client ID | Gmail sign-in |
| Microsoft application (client) ID | Outlook sign-in |
| OpenAI API key (optional) | Higher accuracy analysis |
| Supabase + Vercel accounts (optional, stage 2) | Multi-device sync, live URL, background sync |
| A Mac with Xcode + Apple Developer account (optional) | Native iOS build |
| Google Play developer account (USD 25) | Publishing the AAB |
