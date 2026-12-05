# Testing report

Date: 5 December 2026.

## Automated tests: 17 of 17 passing

Run with `node --test tests/*.test.js` (Node 20+). The GitHub Actions workflow runs them before every build.
They use the realistic simulated inbox in `web/js/samples.js` (budget request, meeting invitation, procurement
approval, finance deadline, newsletter, automated IT notice, a request assigned to a colleague with you in Cc,
a prompt-injection email, a re-delivered duplicate, and a reply that should close a follow-up).

| Test | What it proves |
|---|---|
| Date parsing | "by Friday 3pm", "15 December 2026", ISO dates, "tomorrow", "within 3 days"; ambiguous 05/12 flagged; no date invented from plain text |
| Actionable instruction | Request becomes an Action required proposal with the real deadline and responsible person |
| Missing deadline | No deadline is invented; the proposal is flagged for review |
| Information only | FYI / automated emails create no proposals |
| Assigned to someone else | Not treated as your action |
| Meeting invitation | Detected with its date and start time |
| Project recognition | Known project matched by name or keyword |
| Prompt injection | "Ignore previous instructions…" email changes nothing; nothing is approved automatically |
| AI guard | An AI deadline that is not in the email is removed and flagged |
| Duplicates | Re-delivered and re-synced emails are skipped |
| Approval workflow | Approve, edit-then-approve, reject; all recorded in the audit log; double approval blocked |
| Follow-ups | "Waiting for reply" opens for your request and closes when the reply arrives in the thread |
| Planner | Respects working hours, lunch, meetings, never plans in the past, flags work that cannot meet its deadline |
| Reminders | 1 day / 1 hour offsets, quiet hours move reminders to the morning, none for completed tasks |
| Assistant | Answers come only from stored records |
| Reports | All 7 report types export to CSV and Excel |
| Persistence | Data survives save and reload |

## Browser test (headless Chromium, 390×844 phone size and 1280×860 desktop)

Onboarding with sample emails → dashboard → inbox → approve two proposals, edit one, reject one → generate and
approve a week plan → follow-ups, projects, assistant questions, reports, settings, activity log → page reload.
Result: no JavaScript errors; after reload 3 activities, 4 decided proposals, the approved plan and 19 audit entries
were still there.

## Database

`supabase/schema.sql` was applied to PostgreSQL 16. The `approve_proposal` transaction created the activity and audit
entry, and a second user saw 0 of the first user's activities (row-level security works).

## Not yet tested (needs your accounts or a phone)

- Live Gmail and Outlook sign-in and sync, including token refresh and rate limits.
- OpenAI analysis accuracy on your real email.
- The Android APK on real phones: installation, screen sizes, reminders with the app closed and after a reboot,
  slow connections. A checklist for this is below.

## Phone test checklist

1. Install the APK, open it, allow notifications, tick sample emails.
2. Settings > Send test notification (should appear immediately).
3. Create an activity due in 70 minutes with the 1 hour reminder. Close the app (swipe it away). The reminder should arrive in about 10 minutes.
4. Restart the phone before a reminder is due; it should still arrive.
5. Rotate the phone and try a tablet: layout should adapt (side menu from 900 px wide).
6. Turn on airplane mode and tap Sync: you should see a clear sync error, and no data loss.
7. Connect Gmail and Outlook, sync, approve a proposal, log out of the account and back in: data remains.
