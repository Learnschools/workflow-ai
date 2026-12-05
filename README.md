# WorkFlow AI

A personal work assistant that reads your Gmail and Outlook (read-only), finds instructions,
deadlines and meetings, proposes activities for your approval, plans your day, tracks
follow-ups and reminds you, including when the app is closed.

**Workflow:** email received → AI finds the instruction → activity proposal → you approve or edit →
it goes into your work plan → reminders track it → completion is recorded and reported.

## What is in this folder

| Path | What it is |
|---|---|
| `web/` | The app itself (HTML/CSS/JavaScript, no build step). Runs in a browser and inside the Android app. |
| `web/js/engine.js` | Email intelligence engine: categories, actions, deadlines, responsible person, project, urgency, review flags. |
| `web/js/planner.js` | Daily/weekly/monthly planning with working hours, meetings, dependencies and conflict detection. |
| `web/js/reminders.js` | Reminder rules (1 week, 3 days, 1 day, 1 hour, 15 min, overdue, follow-ups, morning briefing, quiet hours). |
| `web/js/integrations.js` | Gmail API and Microsoft Graph sync (OAuth 2.0 + PKCE, read-only), optional OpenAI analysis. |
| `web/js/assistant.js`, `reports.js` | Assistant that answers from your records only; reports with Excel/CSV/PDF export. |
| `android/` | Android Studio / Gradle project: WebView host, AlarmManager reminders, reboot restore, Android Keystore token encryption, OAuth deep links, file export, printing. |
| `.github/workflows/android.yml` | Builds the debug APK on every push, and the signed release APK + AAB once you add your signing key. |
| `supabase/schema.sql` | PostgreSQL schema with row-level security for the shared multi-device backend (stage 2). |
| `tests/` | 17 automated tests using realistic simulated emails (`node --test tests/*.test.js`). |
| `docs/` | Setup and deployment guide, testing report, user guide. |

## Status (honest)

| Area | Status |
|---|---|
| Email analysis, proposals, approve/edit/reject, audit log | Done and tested (automated tests + browser run) |
| Tasks, projects, follow-ups, planning, conflicts | Done and tested |
| Assistant, dashboard, morning briefing, reports + Excel/CSV/PDF | Done and tested in the browser |
| Data persistence on device, backup/restore | Done and tested (reload test) |
| Gmail and Outlook sync code | Written, **not yet tested against live accounts**: needs your Google and Microsoft app registrations (see `docs/SETUP.md`) |
| OpenAI analysis | Written, **not tested**: needs your API key. The offline rules engine works without it |
| Android app code | Written and compile-checked against the Android 15 API. **The APK has not been built yet**: Google's Android build servers were blocked in the environment it was written in. Build it with the included GitHub Actions workflow or Android Studio (see `docs/SETUP.md`) |
| Reminders when app is closed (Android) | Implemented with AlarmManager + boot receiver; must be confirmed on a real phone |
| iOS app | Not started. The web app installs on iPhone as a home-screen app; a native iOS build needs a Mac with Xcode |
| Shared cloud backend (Supabase) and live web URL | Schema written and verified on PostgreSQL 16 (RLS blocks other users). Not deployed: needs your Supabase and Vercel accounts. Until then, data lives on each device |
| Background email sync while the app is closed | Not yet: sync runs when the app opens and every 15 minutes while it is open. Needs the stage 2 backend |

## Quick start (web, on any computer)

```bash
cd web && python3 -m http.server 8080
# open http://localhost:8080 and tick "Load realistic sample emails"
```
