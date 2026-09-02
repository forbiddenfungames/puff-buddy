# Puff Tracker — a puff-by-puff session log

A small web app for logging cannabis sessions one puff at a time: pick a date,
a strain (from a bundled Leafly-derived list of 2,350 strains) and the total
grams, then log how your head feels after every puff with mood taps and notes.
Everything is timestamped and stored in your browser.

## Run it

```bash
npm install
npm run dev
```

Then open the printed URL (http://localhost:5173 by default). `npm run build`
produces a static site in `dist/` you can host anywhere.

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

1. **New session** — choose the date, search a strain, enter grams. The
   **I got a puff** button appears once the form is complete; tapping it starts
   the session and puff 1.
2. **Live** — the ember shows which puff you're on and a timer since it
   started. The glow is brightest right after a puff and cools over about
   fifteen minutes. Tap mood emojis as often as you like (counts show on each
   tile), and add notes about how your head is. Every tap and note lands in the
   live feed with its offset from the puff start. Tap × on a row to remove a
   mistaken tap.
3. **Another puff** closes the current puff and opens the next one: counter up,
   timer reset, moods and note cleared.
4. **I am done!** ends the session and files it under **History**, where you
   can review every puff's timeline, overall mood totals, resume a session you
   ended by mistake, or delete it.

If you reload mid-session, the live session is restored and the timers keep
running from the original timestamps.

## Data

Sessions live in `localStorage` under the key `puff-tracker.v1`, so they stay in
the browser you used. The **Your data** section at the bottom of History has:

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

`src/data/strains.json` is generated from `data/cannabis.csv`, the
"Cannabis Strains" dataset scraped from Leafly (Kaggle:
`kingburrito666/cannabis-strains`). It carries the name, type, Leafly rating,
effects, flavors and a one-sentence blurb per strain. Regenerate it with:

```bash
npm run strains
```

Strains that aren't in the list can be typed in as custom names.

## Stack

Vite, React 18, TypeScript. No UI framework; styles are in `src/styles.css`.
Mood vocabulary lives in `src/moods.ts` if you want to change the emojis.
