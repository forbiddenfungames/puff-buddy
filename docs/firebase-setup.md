# Enable Puff Tracker sync

This repository includes the public web configuration for **puff-tracker-7781e**
in `src/cloud/project.ts`. Normal local and GitHub Pages builds use that project
without environment variables. Use the steps below to configure a different
Firebase project. Set `VITE_FIREBASE_DISABLED=true` in `.env.local` for device-only
development.

1. Open [Firebase Console](https://console.firebase.google.com/) and create a
   project. Keep the **Spark** plan. Google Analytics is optional and unused.
2. In **Project settings → Your apps**, register a **Web** app. You do not need
   Firebase Hosting; the site can stay on GitHub Pages.
3. In **Authentication → Sign-in method**, enable **Google** and choose the
   project's support email. In **Settings → Authorized domains**, add
   `localhost` and `forbiddenfungames.github.io` (and any other deployed hostname).
   Add hostnames only, without a port or `/puff-tracker/` path.
4. Create a **Cloud Firestore Standard edition** database, ID `(default)`, in
   **production mode**. Choose an EU region if that is where you want the data
   stored. Database location cannot be changed in place later.
5. Publish this repository's `firestore.rules` in **Firestore → Rules**. These
   rules allow each signed-in user to access only their own account records.
   Do not enable test mode or public read/write access.
6. Copy `.env.example` to `.env.local`. Fill its four variables from the web app's
   `firebaseConfig`: `apiKey`, `authDomain`, `projectId`, and `appId`.
7. Restart `npm run dev`. Click **Sign in with Google**, sign in, and wait for
   **Synced**. Repeat on your other device using the same Google account.

The web config is public, like it is in every Firebase web app. Access control
comes from Authentication and Firestore rules. Never use a service-account JSON
key or any administrative credential in a `VITE_` variable.

## GitHub Pages

The checked-in public config works on GitHub Pages without extra variables.
To override it, in **Settings → Secrets and variables → Actions → Variables**,
add `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
`VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID` with the same values.
Rerun the deployment workflow (or push to `main`). Vite embeds the config at
build time, so updating variables alone does not update an existing deployment.

With a Firebase CLI login, rules and indexes can also be deployed together:

```sh
npx firebase login
npx firebase deploy --only firestore --project YOUR_PROJECT_ID
```

Publish the updated `firestore.rules` when deploying session editing. The rules
allow the retained puff-number list used to keep deleted puffs out of synced
sessions and the zero-puff records produced by deleting every puff.

The Pages workflow now runs the sync/recovery tests and `npm run check:rules`.
`firestore-rules.release.json` records the hash of the rules verified as published
for `puff-tracker-7781e`. When changing rules, test them, publish them in Firebase,
verify the published version, and only then update the release record with the
hash printed by the check and the publication time. Deploy compatible rule
changes before publishing the app that uses them. The check is a recorded release
gate; it does not authenticate to Firebase or detect later console rollbacks.

## If sign-in succeeds but sessions appear missing

The September 12 incident was a schema mismatch: the app imported sessions with
`puffNumbers`, while the published rules still rejected that field. The rejected
import left the phone's device data intact, but the signed-in interface showed
empty cloud history. Publishing the updated rules and selecting **Retry sync**
restored both sessions, as confirmed on the affected phone.

Keep the browser's site data intact. After the rule repair, retry sync on the
same phone, browser, and website where the sessions were recorded. Use the same
Google account. Signing in on an empty device does not upload an empty store.

The account panel now includes **Device recovery** whenever that browser has
pending device data or a backup belonging to the signed-in account. It lists the
saved sessions and offers **Download device copy** independently of cloud sync.
Use **Retry device upload** for an unfinished migration, or **Restore missing
sessions** for an older saved backup. Restore merges missing records, keeps
existing cloud sessions and intentional deletions, and never removes the backup.

Migration saves the exact input before its first cloud write. Distinct later
migrations retain earlier recovery copies; retries do not create duplicate
copies. Malformed inputs remain downloadable instead of becoming empty history.
These recovery controls require publishing the updated frontend; the Firebase
rule repair takes effect independently of a Pages deployment.

## Verify on two devices

- Sign in on device A; check that existing history and the active session migrate.
- Sign in with the same Google account on device B. Compare history and Live.
- Add a mood on A and a note on B. Both should appear on both devices.
- Disconnect A, add a note, and reconnect. Pending sync should become Synced.
- End the session on B. It should move to History on A too.
- Sign out and use a different account. The previous account's history must not appear.

Google may block sign-in inside some embedded browsers. In that case, open the
app in a normal Chrome, Safari, Firefox, or Edge tab and sign in there. If a
popup is blocked, allow popups for the app and retry. The Google account chooser
is the only place you should enter your Google credentials.

## Data layout and conflict handling

All documents live under `users/{firebaseUid}`:

- `sessions/{id}`: session metadata, end time, last allocated puff number,
  optional retained puff numbers after editing, and a deletion marker.
- `puffs/{id}`: a single puff's number and timestamps.
- `events/{id}`: a single mood or note, with a deletion marker.
- `state/active`: the account's current session ID.

Firestore transactions serialize session lifecycle changes. A stale device
cannot end the wrong puff, replace another active session, or delete a resumed
session from History. Individual event writes can queue offline. Migration
inserts missing records and keeps cloud state and deletion markers; retries do
not duplicate events. Account caches and listeners are scoped to the current UID.

Edits remove selected numbers from the retained puff list in a transaction.
Other puffs keep their original numbers and timestamps. Concurrent deletions
merge, and a late offline note for a deleted puff stays hidden. Resuming
reopens the last remaining puff, or allocates a new one if none remain.

History subscriptions currently load all of your records, which is appropriate
for personal use. If usage grows, add paginated history before onboarding many
users. The Spark plan has fixed free quotas; this integration does not enable
billing. Check [Firebase pricing](https://firebase.google.com/pricing) for the
current allowances.

Migration inputs are retained locally under
`puff-tracker.v1.backup.{firebaseUid}` (with a numeric suffix for subsequent
distinct copies). The normal **Export backup (JSON)** button
exports your account's current data. A failed migration leaves the original
device data intact and can be retried using **Retry sync**.
