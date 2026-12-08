# Puff Tracker — a puff-by-puff session log

A small web app for logging cannabis sessions one puff at a time: pick a date,
a strain (from a bundled Leafly-derived list of 7,974 strains) and the total
grams, then log how your head feels after every puff with mood taps and notes.
Everything is timestamped. Use the app in this browser, or sign in with Google
to sync your history and active session across devices.

## Run it

```bash
npm install
npm run dev
```

Then open the printed URL (http://localhost:5173 by default). `npm run build`
produces a static site in `dist/` you can host anywhere.

## Google sign-in and device sync

The app includes Puff Tracker's public Firebase configuration. To use a different
project, follow [the Firebase setup guide](docs/firebase-setup.md). This uses Google
sign-in and Cloud Firestore on the free Spark plan; no custom server is needed.

Sign in with the same Google account on each device. The first sign-in uploads
that device's existing history and keeps its active session running. If your
account already has another active session, the device session is saved in
History. A local recovery copy is retained after successful migration.

There is one shared active session per account. Moods and notes update live and
queue locally when offline, including across reloads in browsers supporting
IndexedDB. Starting, ending, resuming, editing, discarding, deleting, importing, and
moving to the next puff require a connection. These operations check the latest
account state to prevent conflicting changes from two devices. Offline notes
remain attached to the puff you saw, even if another device has moved on.

Wait for **Synced** before switching devices. **Pending sync** means a change
has not reached Firebase yet. Sign-out is disabled until pending changes finish.
Account data is cached in this browser for offline use; use a trusted device.
Signed-out use has separate device data. Deletions are soft deletes so stale
imports cannot restore deleted sessions, puffs, or events.

Run the sync and security tests with `npm run test:sync` (Java 21+ required).
The tests use a local demo
Firebase project and do not contact a production database.

## Publish on GitHub Pages

Every push to `main` builds the site and deploys it to
https://puff.forbiddenfungames.com/ via
`.github/workflows/deploy.yml`. One-time setup in the GitHub repo: open
**Settings → Pages** and set **Source** to **GitHub Actions**. Until that is
done the deploy job fails; re-run it from the Actions tab afterwards, or push
again.

The workflow sets `BASE_PATH=/puff-tracker/` so asset URLs work under the
repo subpath. If you move the site to a custom domain or a root URL, change
that value (or drop it) in the workflow.

## How it works

1. **New session** — choose a date, search for a strain and enter grams with a
   comma or a dot. This browser remembers your strain selection, unfinished
   search and amount as you edit them, even before you start a session. Each
   account and signed-out use have separate drafts. Tap **I got a puff** to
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
4. **I am done!** asks for confirmation before ending the session and filing it
   under **History**. After two hours from the first puff, it also asks whether
   you forgot to end the session. Keep **Just now**, or choose **Earlier — adjust
   end time** to enter the actual end date and local time. This updates the session
   and final puff together; the end cannot be before a recorded puff, mood or note,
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
   or text. Notes stay private unless you select **Include notes**. The preview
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

If you reload mid-session, the live session is restored and the timers keep
running from the original timestamps.

Browser Back/Forward and Android's Back button follow your navigation between
the session, History, and session details. Back closes an open finish/discard
dialog or leaves Edit without saving its pending changes. Reloading keeps the
current screen. At the first screen in your visit, Back leaves the app normally.
Run navigation regression tests with `npm run test:navigation`.

## Data

Device-only sessions live in `localStorage` under `puff-tracker.v1`. Signed-in
sessions live in your account's Firestore records with a browser cache. The
**Your data** section in Settings includes

- **Copy as text** and **Download Markdown**: a readable log with a heading
  per session and puff and one line per mood tap or note. Copy puts formatted
  text on the clipboard, so pasting into Google Docs, Apple Notes or an email
  keeps the headings and lists. Each session's detail view has its own
  **Copy as text** button too.
- **Export backup (JSON)**: everything, including a session in progress. This is
  the file Import reads.
- **Export spreadsheet (CSV)**: one row per mood tap or note (a puff with nothing
  logged still gets a row), with session, strain, grams, puff number, timestamps
  and seconds into the puff. Opens cleanly in Excel, Numbers or Google Sheets.
- **Import backup**: merges a JSON backup in. Sessions already present are kept,
  new ones are added, so importing the same file twice is safe. A session that
  was in progress when the backup was made is filed as finished.

Shape of a stored session:

```json
{
  "id": "m0abc123xyz",
  "date": "2026-09-02",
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
        { "id": "…", "at": 1788000030000, "kind": "mood", "emoji": "😌", "label": "Relaxed" },
        { "id": "…", "at": 1788000120000, "kind": "note", "text": "head feels light, ears warm" }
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

After updating the CSV, regenerate `src/data/strains.json` and the Leafly
link exceptions in `src/data/leafly-slugs.json` locally with

```bash
npm run strains
```

This command uses only the checked-in CSV. Deploy the regenerated files with
the app to publish a refresh.

Strains that aren't in the list can be typed in as custom names.

## Stack

Vite, React 18, TypeScript. No UI framework; styles are in `src/styles.css`.
Mood vocabulary lives in `src/moods.ts` if you want to change the emojis.
