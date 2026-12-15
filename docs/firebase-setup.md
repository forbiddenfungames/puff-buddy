# Set up and release Puff Buddy sync

For changes to the name and logo shown during Google sign-in, follow the
[branding release guide](branding-release.md).

Every build offers Google sign-in under **Account**. Visitors can use the
guest journal by staying signed out. The default Firebase web configuration
is in `src/cloud/project.ts`. Use a separate Firebase project for development
and staging when testing account data.

## Configure a project

1. In the [Firebase console](https://console.firebase.google.com/), register
   a web app. Sign-in and sync work independently of the optional usage analytics below.
2. Enable Google sign-in under Authentication. Set the support email and
   authorize the deployed hostname. Enter only the hostname, without a port
   or project path. Authorize `localhost` only in development projects.
3. Create the default Cloud Firestore database in production mode. Choose a
   region appropriate for the people using the journal. Keep access closed
   until you publish and test the owner-only rules.
4. Copy `.env.example` to `.env.local` and supply the four values from the same
   Firebase web app. Set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
   `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` together. Restart
   Vite after changing them. An incomplete set stops the dev server from
   starting and fails production builds.
5. For Pages, set the same values under **Settings → Secrets and variables →
   Actions → Variables** and run the workflow again. Vite embeds them at build
   time, including the optional App Check key and analytics measurement ID.

All `VITE_` values are public. Keep administrator credentials, service-account
files and App Check debug tokens out of the bundle, repository and build logs.
Use a dedicated origin for the journal. Other pages on the same hostname,
scheme and port can access its browser storage even under different paths.

## Enable usage analytics

For default-on feature counts and their private daily report, see the
[aggregate counter service](../counter-service/README.md). Its totals include
actions from browsers that also opt in to GA4. Use the daily totals for action
volume and GA4 for paths among consenting browsers. Adding counts across these
reports would count some actions twice.

1. In Firebase **Project settings → Integrations**, enable Google Analytics for
   the intended project. In the linked GA4 property, open **Admin → Data streams**
   and select Puff Buddy’s web stream. Copy its public `G-` measurement ID.
   Use a separate stream for staging. [Firebase Analytics setup](https://firebase.google.com/docs/analytics/web/get-started) · [Find the measurement ID](https://support.google.com/analytics/answer/12270356)
2. Before deploying, switch **Enhanced measurement** off for that stream. This
   keeps Google’s automatic form, search, outbound-link and history tracking
   from collecting extra data. Keep **User-provided data collection** off for
   both the property and the Google tag. Leave Google signals and ads
   personalization disabled and keep the property unlinked from advertising
   destinations. [Enhanced measurement](https://support.google.com/analytics/answer/9216061) · [User-provided data settings](https://support.google.com/analytics/answer/14077171) · [Google signals and ad personalization](https://support.google.com/analytics/answer/9445345)
3. Set `VITE_FIREBASE_MEASUREMENT_ID` in the repository’s **Settings → Secrets
   and variables → Actions → Variables** and rerun the Pages workflow. For a
   local test, use the staging ID in `.env.local` and restart Vite. Leave
   the ID empty to turn off analytics for the build. Existing environments
   with `VITE_FIREBASE_DISABLED=true` also keep analytics off after rebuilding.
   Google sign-in remains available in both cases.
4. Open the staging build in a fresh browser profile. Under
   **Settings → Usage analytics**, turn on **Share usage with Google Analytics**,
   visit History and Statistics, and start and finish a test journal entry.
   In GA4 **Reports → Realtime**, check the event counts and page titles.
   In the same setting, turn sharing off, then switch screens.
   In the browser’s Network panel, confirm that subsequent actions generate no
   new GA collection requests. [Realtime reports](https://support.google.com/analytics/answer/9271392)

In **Reports → Engagement → Events**, choose a date range to see how often
people started, finished or resumed a journal session (`journal_started`,
`journal_finished`, `journal_resumed`) or used History search
(`history_searched`). **Event count** measures occurrences and **Total users**
counts distinct Analytics users who triggered each event. Use **Pages and
screens** and group by page title to compare views of `setup`, `live`,
`history`, `statistics`, `detail` and `settings`. GA’s own
`session_start` means a visit to the app. A journal session starts when the
app records `journal_started`. [Events report](https://support.google.com/analytics/answer/12926615) · [Pages and screens report](https://support.google.com/analytics/answer/12926732)

Reports begin when people opt in on this release. They cover guests and
signed-in users who turn it on in Settings and whose browsers deliver events. One
person using multiple browsers or clearing cookies can count more than once.
The app sends fixed screen and action names to GA4 and keeps journal contents,
search text and Firebase account identifiers out of the events.

## Roll out rules and the web app together

This release changes child writes and deletions. Updated puff and event writes
include a parent document key. Earlier clients omit that key, and earlier
rules reject the updated writes and erasure operations. Plan a coordinated
cutover. A Pages deployment does not change Firebase rules.

Encryption also adds an owner-only policy at `users/{uid}/security/notes`.
Publish the updated rules before serving this build. The app checks the policy
before opening the journal. Once a user enables encryption, earlier clients’
plaintext note writes are rejected. Keep those tabs online until pending edits
sync, then reload them before enabling encryption. The owner chooses a journal
password. The version 2 policy stores its public salt, key fingerprint and
migration state. An interrupted migration resumes with the same password.
Older backups and device caches can still contain plaintext. In staging, use
an account with existing notes. In **Settings → Privacy & storage → Note encryption**,
choose **Encrypt**, enter and confirm the journal password, and select **Trust
this browser after sign-out**. Sign out and back in to verify trusted access. Sign in from a second
browser, unlock with the password, and verify that new notes, old notes and
imports contain only ciphertext in Firestore. Test an incorrect password and
an interrupted migration. An unrecognized policy blocks setup and migration
and preserves the account's existing records.

To test turning encryption off, choose **Decrypt** in an unlocked journal.
Check that the dialog reflects this browser’s trust preference. Enter the
current journal password and choose **Confirm with Google**. The policy changes from `ready`
to `decrypting` while the browser converts existing notes. Use **Continue
turning off encryption** if the operation is interrupted. Verify the policy
reaches `off`, the notes retain their text, and a fresh browser opens the
journal after Google sign-in. Test enabling encryption again with a new
journal password. Earlier app versions may need a reload to read these
policy states.

1. Run `npm ci`, `npm test`, `npm run test:sync` and `npm run build`. The
   integration suite uses a demo project and the local Firestore emulator.
   Use Java 21 or later and leave port 8080 available.
2. Publish the checked-in rules to a staging project. Verify the target ID
   before running the command below. Test the matching staging build with
   synthetic records using the checklist below.
3. Before changing production, ask existing users to finish syncing, export
   their journals and close older tabs. Schedule a short maintenance window.
4. Publish the reviewed rules to the intended production project. Confirm the
   active rules and project in Firebase. Check that they match the tested file.
   Record the actual project ID, publication time and normalized SHA-256 in
   `firestore-rules.release.json` only after verification.
5. Run `npm run check:rules` with the intended project configuration and
   deploy the matching frontend. Have users reload before writing. Verify
   the deployed version and exercise sign-in, sync and deletion using a
   dedicated test account before sharing widely.

For each authorized project, publish under **Firestore → Rules** or use
the Firebase CLI from the repository root with the intended project ID.

```sh
npx firebase login
npx firebase deploy --only firestore:rules --project YOUR_PROJECT_ID
```

### What the release check proves

`npm run check:rules` compares the expected project and local rules hash
with the release record. The hash normalizes line endings and trims surrounding
whitespace. A mismatch after changing rules is expected until the rules have
been published, verified and recorded. The script cannot inspect live rules,
detect a console rollback or publish a release. Never update the record just
to make CI pass. Every Pages release runs this check. If a rollout fails,
verify the frontend and rules as a pair before resuming the release.

## Enable App Check in stages

Follow the [Firebase reCAPTCHA Enterprise setup guide](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider).
Create a score-based web key for the deployed domains in the correct project.
Keep localhost off the production key. Register the web app and key in
Firebase App Check, then set `VITE_FIREBASE_APPCHECK_SITE_KEY` to the public
site key and rebuild.

First deploy the configured client with enforcement off. Check App Check
metrics for legitimate clients, including mobile browsers, and review the
provider's usage and costs. Once the clients you support send valid tokens,
[enable enforcement](https://firebase.google.com/docs/app-check/enable-enforcement)
for Firestore and verify sign-in, reads and writes again. A site key alone
does not enforce App Check. Enforcement can block older or unconfigured
clients. Continue to require authentication and owner-only rules.

## Verify with two devices and two test accounts

- Record a guest session and a note on device A. Sign in. Check that account
  History remains separate and **Keep on this device** leaves the guest
  session available after sign-out.
- Sign in again. In **Settings → Guest history**, verify the destination and
  select **Upload guest history**. On device B, sign in with the same account
  and confirm the sessions, notes and active puff match.
- Add a mood on A and a note on B. Disconnect A, add another note, reconnect
  and confirm the new note appears on the other device. Open a session online
  in the deployed build, disconnect and reload the same signed-in tab. Verify
  that the app reopens and the previously loaded session is available.
- Delete a note, a puff and a finished session. Verify the removed contents
  disappear on both devices and stay gone after reimporting an older backup.
- Sign out and switch accounts. Confirm the previous account's sessions,
  pending recovery records and strain filters are absent. Test **Forget
  this device** separately from normal sign-out.
- Use **Delete account** only on a disposable account. Verify that journal
  documents and the Firebase Authentication user are gone, the erased UID
  marker remains and an older tab cannot recreate the data.

## Recover interrupted uploads

Return to the same browser, site and Google account. Keep its site data intact.
Under **Settings → Device recovery**, download a copy before troubleshooting.
Select **Retry device upload** for an unfinished transfer or **Restore missing
sessions** for an older saved backup. **Retry sync** refreshes subscriptions
without uploading guest history. After a successful upload, the matching
recovery copy is removed. New records made while signed out stay separate.

If sign-in works but a write fails, compare the deployed rules, selected
project and App Check metrics with the app version. If a popup is blocked or sign-in fails in an embedded browser,
open the site in a regular browser.
A different browser cannot read guest data from the original one.

## Storage, deletion and quotas

Guest records use `puff-tracker.v1` in local storage. An approved transfer
moves the reviewed snapshot into a UID-specific pending key before its first
network write. Old owner-marked copies are separated from the guest journal
before guest access. A full browser store can block that transfer. Preserve
the original browser data and export an available copy before clearing space.

Firebase Authentication uses [local persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence), so a login lasts until sign-out.
A tab signed in under an earlier build keeps its tab-only login until it
closes. Use **Forget this device** to remove previous offline data after syncing.
Google sign-in requires a connection. After the deployed app has cached its
files, it can reopen offline. Firestore automatically caches loaded account
records in supported browsers. Signed-in users can start and finish sessions
offline and add moods and notes to the current puff. The app keeps pending
session changes on this device under the account that made them. It syncs them
when the app is open with that account and the connection returns. If two devices
have different active sessions, the session already active in Firestore stays
active. The client finishes the offline session at sync time and saves it
in History. A complete journal backup requires loading
the full history while online. [Firestore offline storage](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
Signing out clears the account setup draft but can leave cached records
and recovery data behind. **Forget this device** attempts to clear that
account’s local copies and the project’s shared Firestore cache in this
browser. Wait for writes on all tabs to sync and close other tabs first.
Shared files and data on other browsers must be handled separately.

Firestore keeps sessions, puffs, events and active state under
`users/{firebaseUid}`. A removed session retains its ID and deletion flag.
A removed event keeps its identifiers and deletion flag without the note or
mood. Removing a puff updates the session's retained numbers and purges the
puff and its events. When the account searches its full journal, opens
Statistics, or prepares an export online, the complete server snapshot
lets the client clean up older deleted content
and interrupted purges. Retry sync after a failed edit also requests the
complete journal. Publishing rules alone does not erase historical
records for inactive accounts.

The rules require authentication within the past five minutes to start or
retry account deletion. After Google reauthentication, the app blocks new writes with an
`erasedAccounts/{firebaseUid}` marker containing `erased: true`. The app deletes
journal documents in batches and removes the Puff Buddy Authentication user.
The marker protects against devices with still-valid credentials. If deletion
is interrupted, reconnect and finish the deletion. The user's Google account
is separate.

On the signed-in New session or Live screen, the app listens to the active
pointer and, if present, the active session and its puffs and events. A direct
link to a finished session also loads that entry. Opening the strain picker
can query sessions with saved custom strains. History reads session summaries
in pages of 20, with a lookahead to check for another page. Expanding or
sharing a summary loads its puffs and events. Full-journal searches, Statistics,
and **Prepare export and view totals** request all records. After that
first full load the app shares the same subscription across screens until
the account tracker closes. Imports, cleanup and deletion can add reads,
writes and deletes. Monitor
[Firestore usage and quotas](https://firebase.google.com/docs/firestore/quotas)
before increasing traffic. If sync is unavailable, keep the current tab open,
export a JSON backup and retry when service returns. A cached export may lack
changes made elsewhere.
