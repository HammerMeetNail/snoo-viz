# snoo-viz

A single offline page for looking at one baby's Snoo data export. You open
`index.html` by double-clicking it and pick the unzipped export folder
(`personal-data`). The page shows a summary, a sleep chart with one row per
night, weekly trends, soothing levels, settings changes, and growth.

It never sends anything anywhere: no server, no dependencies, no build step,
no network calls of any kind. Plain HTML, CSS, and JavaScript.

## Using it

1. Unzip the Snoo export so you have a `personal-data` folder.
2. Open `index.html` in Chrome or Safari (it works from `file://`).
3. Press "Choose folder" and pick `personal-data`.

If you only pick the sleep CSV, the page asks for the birth date instead.
Reloading the page clears everything.

## Files

| File | What it does |
|------|--------------|
| `index.html` | The page. Markup and styles. |
| `snoo-core.js` | Parsing and analysis. No DOM, runs in Node too. |
| `snoo-ui.js` | Loading and rendering (hand-built SVG charts). |
| `check.js` | Prints checksum lines for an export folder, for verifying `snoo-core.js` against the Python reference implementation. |

```sh
node check.js ~/Downloads/personal-data
```

The reference implementation (`reference.py`) and its expected output
(`expected.txt`) live next to the export at `~/Downloads/snoo-viz/` and are
deliberately not in this repo. The output of `check.js` should match
`expected.txt` exactly. The same must hold under a foreign time zone
(`TZ=Asia/Tokyo node check.js ...`), because all times come from the data,
never from the computer's clock settings.

## How the numbers are derived

The Snoo logs sessions: every stretch the baby spent in the bassinet, with the
soothing level at each moment. From those:

- Sessions that start or end less than 10 minutes apart are merged into one
  sleep (restarts and resettles). Stretches under 5 minutes are dropped.
- A night runs from noon to noon: a sleep that starts at 2 a.m. belongs to the
  night before it. Only night-kind sleeps count toward the statistics; day
  sleeps still appear on the chart.
- "Calm" is baseline rocking and white noise. Levels 1 to 4 are the Snoo
  escalating because of crying; a timeout means the Snoo stopped and waited
  for a parent.
- Ages are counted from the birth date in `baby-data.csv`. The unreliable `age`
  column in the export is ignored.

## Privacy

- `profile-data.csv` (parent's name and email) is recognised by its header and
  skipped. It is never read, parsed, or displayed.
- The baby's name and the device serial number are never shown.
- Data lives in the page's memory until you reload. Nothing is written to disk,
  nothing is uploaded, nothing is logged to the console.

The export folder itself is kept out of this repo on purpose, and this repo
should not be pushed anywhere.

## Known limits

The Snoo only sees the bassinet, so this shows nights, not sleep as a whole;
naps mostly happened elsewhere. One baby, light theme, laptop width. No zip
loading, no export, no history — by design.
