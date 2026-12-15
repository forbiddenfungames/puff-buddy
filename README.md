# Puff Buddy — your personal cannabis journal

Log a cannabis session one puff at a time. Choose a date, strain and amount,
then record timestamped moods and notes. You can keep a journal in one browser
or use Google sign-in to sync across devices.

## Run locally

Use Node.js 22.13 or newer.

Google sign-in is available locally and in production. By default, the app uses
the public Firebase project in `src/cloud/project.ts`. To test with a separate
project, set all four Firebase web app values from `.env.example` in
`.env.local`. You can also use the journal as a guest.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. Run `npm test` for unit, rendering and interaction
tests and `npm run test:sync` for integration and security tests against the
local Firestore emulator. The emulator requires Java 21 or later.
`npm run lint` and `npm run typecheck` check the app, its tests and the build
tools. `npm run format` applies the Prettier layout that CI and deployment check.
`npm run build` typechecks, then writes the static site to `dist/`.

## What stays on this device

**Guest history** lives in this browser. Anyone using the same browser profile
can open it while signed out. Sign-in leaves that history in place. To move it
to your account, open **Settings → Guest history**, check the destination
email and session count, then choose **Upload guest history**. This includes
notes, moods and any active session. Choose **Keep on this device** to leave
it available when signed out. Only upload your own records.

**Signed-in history** syncs through Firebase Authentication and Cloud Firestore.
Open **Account → Sign in with Google** in the top-right corner. Open **Account**
to find **Settings**, check which account is signed in, or sign out.
Opening New session or Live syncs just the current session. History shows
the latest 20 finished sessions. Choose **Show more sessions** for older
entries or **Show timeline and notes** to load one signed-in entry in detail.
Search and Statistics use the entire journal. In Settings, **Prepare export
and view totals** loads the journal for a backup or readable copy.
Google sign-in requires a connection. You stay signed in on that browser, in
every tab, until you sign out. Sign out on shared devices.
After the deployed app has loaded online and cached its files, you can reopen
it offline. Guest sessions stay in this browser. While signed in, the browser
automatically saves the account records it loads for offline use. Regular
sign-out clears your account setup draft. Cached records and unfinished
transfers can remain on the device.

**Settings → Privacy & storage** provides separate controls for each scope.

- **Clear device history** removes the signed-out journal and its setup draft
  from this browser. Export a backup first if you want to keep them.
- **Forget this device** signs you out and clears this account’s trusted access and local copies from the browser.
  Download unfinished uploads first. The offline cache is shared across
  accounts in this browser, so sync and close other tabs before clearing it.
- **Delete account** asks you to verify your Google identity again, then
  erases synced journal records and the Puff Buddy login.
  A marker for the erased Firebase user ID prevents stale devices from writing
  the records back. Your Google account, guest history, files you exported,
  shared copies and data already cached on other devices are separate.

An individual synced deletion removes the content and keeps only the
identifiers needed to prevent recovery from an old backup. Removing a puff
also removes its events. Earlier local backups can still contain that data.
Use **Forget this device** on each browser where you kept a copy.

The app serves its [fonts](public/font-licenses.txt) and strain catalog locally. Opening a Leafly link
sends the selected strain or custom search term to Leafly. Enabled Firebase
services and optional reCAPTCHA Enterprise can contact Google. To protect synced note text, open
**Settings → Privacy & storage → Note encryption** and choose **Encrypt**.
Enter and confirm a journal passphrase of at least 15 characters, or let
your browser’s password manager generate and save one. You’ll need
it to open your notes on a new browser. Resetting your Google password cannot
recover your journal password. An unlocked browser encrypts new notes and
imports before sync and converts existing cloud notes. Administrators can
still read other fields such as moods, timestamps and strains. Guest journals,
old local copies and exports can contain readable notes.

The **Encrypt** dialog starts with **Trust this browser after sign-out** unchecked.
On a private browser, you can select it here or when you unlock your notes.
Anyone who opens the signed-in journal in that browser profile can then
open its notes without entering the journal password. Leave this option off
on shared browsers. To change it later, open the **Decrypt** dialog, change
the checkbox and choose **Save trust preference**. Your notes stay encrypted.
The same dialog offers **Lock this tab and forget this browser** on a trusted browser.

To turn encryption off, choose **Decrypt** under **Note encryption**, enter
your current journal password, then choose **Confirm with Google**. Your browser
decrypts the synced notes. Authorized
Firebase administrators can then read existing and future note text. If you
close the tab midway, reopen the journal and choose **Continue turning off
encryption** to finish.

## Sync and recovery

Each account has one active session. If a guest session is in progress when
you upload, it stays active unless the account already has an active session.
In that case, the guest session goes to History. Uploads that fail after
starting stay under the selected account in this browser. Open **Settings →
Device recovery** on the same account to download or retry them. A successful
upload removes the matching recovery copy.

While signed in, you can start and finish sessions offline, including a session
you started online and loaded on this device. You can add moods and notes to
the current puff and start another session after finishing one. Puff Buddy saves
these changes on this device across reloads. Open the app with the same account
after reconnecting to sync them. Finished sessions keep the end time you recorded.
If you leave an offline session running and another device already has an active
session when you reconnect, the other session stays active. Puff Buddy ends the
offline session at sync time and saves it in History. Moving to another puff, editing a
finished session, and resuming one still require a connection.

If browser storage fills up or sync reaches a quota, export the available
data before closing the tab. An offline export can
contain only the records this browser has loaded. For a full backup,
reconnect and use **Prepare export and view totals** in Settings.

JSON imports accept up to 16 MiB and 10,000 sessions per file, with at most
10,000 puffs and events combined in a session. Keep the original file if
an import fails. Existing browser journals can open above these limits.

## Publish on GitHub Pages

For the Puff Buddy rename, follow the [branding release guide](docs/branding-release.md)
to update the public site and the name users see during Google sign-in.

In the repository's **Settings → Pages**, choose **GitHub Actions** as the
source. The [deployment workflow](.github/workflows/deploy.yml) runs on pushes
to `main` and manual dispatch. The [CI workflow](.github/workflows/ci.yml) runs
the same checks on other branches. The deployment sets `BASE_PATH` to `./` so one
build works at both `/puff-buddy/` and the root of a custom domain.

The build writes a Content-Security-Policy into the journal page. It limits which
sites the page can load code from and contact, based on the services you configure.
If you add a service, allow its hosts in
[content-security-policy.ts](tools/content-security-policy.ts) and test with
`npm run build` and `npm run preview`, because the dev server does not apply it.

Give the journal a dedicated hostname to keep other projects from accessing
its browser storage. Browser storage stays with the old hostname. Before
switching, export guest history, let pending changes sync and authorize the
new hostname in Firebase Authentication.

Follow the [Firebase rollout guide](docs/firebase-setup.md) before releasing.
Publish Firestore rules separately from the Pages workflow.
`npm run check:rules` checks the recorded release against local rules.
A successful check alone cannot confirm which rules Firebase currently serves.

## How it works

1. **New session** — choose a date, search for a strain and enter grams with a
   comma or a dot. This browser saves the strain, unfinished search and amount
   as you edit them. Each account and the guest journal have separate drafts.
   Tap **Log first puff** to
   start the session and puff 1.
2. **Live** — the ember shows which puff you're on and a timer since it
   started. The glow is brightest right after a puff and cools over about
   fifteen minutes. Tap mood emojis as often as you like (counts show on each
   tile), and add notes about how your head is. Every tap and note lands in the
   live feed with its offset from the puff start. Tap × on a row to remove a
   mistaken tap. Drag or swipe through the puff circles (or use the arrows) to
   revisit earlier puffs, with a compact recap of their feelings, notes, and
   completed duration. **Back to active puff** returns to logging without losing
   an unfinished note. Keyboard users can use Left/Right and Home/End on a circle.
3. **Another puff** closes the current puff and opens the next one: counter up,
   timer reset, moods and note cleared.
4. **Finish session** asks for confirmation before ending the session and filing it
   under **History**. After two hours from the first puff, you can adjust when
   the session ended. Keep **Just now**, or choose **Earlier — adjust
   end time** to enter the actual end date and local time. This updates the session
   and final puff together. The end cannot be before a recorded puff, mood or note,
   or in the future. Choose **Keep going** to return to the live session.
5. **History** shows each session's puff count, labeled moods and notes, with
   the earliest note first. Search across strains, moods, emojis, notes, dates,
   times and amounts. Choose a suggested strain to filter by its exact name.
   For example, choosing **Amnesia** excludes **Amnesia Haze**. Type an emotion
   or emoji and choose a suggestion such as **😄 Happy** to see sessions where
   you recorded that emotion. A mention in a note alone won't count. You can
   combine several emotions with a strain and keywords. Press **↓** to focus
   the suggestions and **Enter** to choose one.
   Press **Enter** in the search bar to keep your text as a green keyword filter
   below the search bar, then type again to narrow the results. Use the × on
   a filter to remove it. All terms must match the same session. Yellow
   highlights apply only to text currently in the search bar.
   Numbers on the timeline mark puff starts. Their spacing shows elapsed time.
   Positive moods appear in green and negative moods in red. Repeated taps of
   the same emoji within a minute of the first tap share a count. Nearby notes
   group the same way. Tap any marker to see each entry, its time and puff number.
   Select and copy text directly from an entry. The icon beside the strain title
   opens the strain page on Leafly in a new tab or searches for a custom name.
   Use the share icon beside the pencil to preview one saved session as a PNG
   or text. The share preview omits notes unless you select **Include notes**. It
   is generated on your device. Choose a destination in the system share sheet
   where supported, or download the image or copy the text to share it yourself.
   Use the pencil icon to resume or delete the session, or to mark individual
   puffs for deletion. **Save changes** removes the marked puffs and their moods
   and notes. You can also undo a selection or cancel the edit. **Resume session**
   reopens the last remaining puff, or starts a new one if none remain. Finish
   any active session first. **Delete session** asks for confirmation before
   removing the entire session.
6. **History → Statistics** shows all-time totals and a breakdown by strain
   for finished sessions. It shows sessions, puffs, grams, elapsed time, notes
   and each positive or negative mood tap, including repeats. Strains with the
   most sessions appear first. Select any column heading to sort, then select
   it again to reverse the order. The arrow shows the current direction.
   Select a strain name to open **Sessions** with just that strain’s finished
   sessions. Search within those results or use the × beside the strain name
   to remove the filter. Searches leave the all-time totals unchanged.

Reloading restores the last saved session. Timers use the original timestamps.

Browser Back/Forward and Android's Back button follow your navigation between
the session, History, and session details. Back closes an open finish/discard
dialog or leaves Edit without saving its pending changes. A reload can restore the
screen, while private strain filters reset. At the first screen in your visit,
Back leaves the app normally.
Run navigation regression tests with `npm run test:navigation`.

## Data

Open **Settings → Your data** to export or import the journal currently in view.
Backups and readable copies can include sensitive notes.

- **Copy as text** and **Download Markdown** produce a readable log with a heading
  per session and puff. Each session also has a **Copy as text** button.
- **Export backup (JSON)** includes any session in progress. This is the format
  you can import later.
- **Export spreadsheet (CSV)** writes one row per mood or note, plus a row for
  each puff without events. Text that resembles a spreadsheet formula is escaped.
- **Import backup** merges a JSON backup into the current journal. An unfinished
  session in the file is filed as finished. On a signed-in device, importing
  sends those records to the account.

A stored session has the following shape.

```json
{
  "id": "m0abc123xyz",
  "date": "2026-08-29",
  "strain": { "name": "Blue Dream", "type": "hybrid" },
  "grams": 0.5,
  "startedAt": 1788000000000,
  "endedAt": 1788003600000,
  "puffs": [
    {
      "n": 1,
      "startedAt": 1788000000000,
      "endedAt": 1788000900000,
      "events": [
        { "id": "mood-1", "at": 1788000030000, "kind": "mood", "emoji": "😌", "label": "Relaxed" },
        { "id": "note-1", "at": 1788000120000, "kind": "note", "text": "head feels light, ears warm" }
      ]
    }
  ]
}
```

## Strain list

The app loads a local snapshot when the strain picker opens. The December 8,
2026 refresh of `data/cannabis.csv` includes 7,933 entries from
[Hormold's Leafly export](https://huggingface.co/datasets/Hormold/leafly-full-dump-cannabis/blob/8b486d34b0df86f03d0709d057bb46ac6ebc2d53/flattened_strains.csv)
published May 18, 2025, and 41 unmatched entries from the
[original Kaggle dataset](https://www.kaggle.com/datasets/kingburrito666/cannabis-strains)
published in 2017. The CSV's `Source` column gives the publication year.
See [data attribution and licensing](public/leafly-data-license.txt).

The import kept classified strains, excluded concentrate products from the
new export, and favored the most-reviewed record for duplicate names.
For matching Leafly slugs, it kept existing names where a rename would
split session statistics. Ratings are rounded to one decimal. The CSV
keeps the top effect, then the highest positive scores up to five effects
and three flavors, and a short description when available.

After updating the CSV, regenerate the search index in `src/data/strains.json`,
the selected-strain records in `src/data/strain-details/` and the Leafly
link exceptions in `src/data/leafly-slugs.json` locally with

```bash
npm run strains
```

This command uses only the checked-in CSV. Deploy the regenerated files with
the app to publish a refresh.

Strains that aren't in the list can be typed in as custom names.

## Stack

The app uses Vite, React and TypeScript. Styles live in `src/styles.css`.
Mood vocabulary lives in `src/moods.ts` if you want to change the emojis.

Tests live in `tests/`. Those in `tests/dom/` drive the interface in a simulated
browser, with `tests/dom/fakeCloud.ts` standing in for Firebase, and
`tests/emulator/` needs the Firestore emulator. Build tools live in `tools/`
and the offline service worker in `src/sw/`.
