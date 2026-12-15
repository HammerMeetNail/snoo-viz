# Snoo sleep visualizer: build plan

> **Note:** this is the build plan the code was written to, with personal data
> redacted. The real birth date, calendar dates, journal measurements, time
> zone and example IDs are replaced with obviously fictitious values, so
> examples that quote them do not match the real export. Numbers describing
> the shape of the export (row and session counts, week numbers, durations,
> timeouts) are unchanged. `reference.py` and `expected.txt` stay out of this
> repo; `check.js` must still match `expected.txt` byte for byte.

You are building a small, private, offline web page that visualizes one baby's
Snoo smart-bassinet data export. Read this whole document before writing any
code. Follow it literally. Where it gives exact rules, numbers, colours or
formats, use them exactly. If something here seems wrong, stop and say so
rather than improvising.

## 0. What already exists in this folder

`~/Downloads/snoo-viz/` contains:

| File | What it is | May you edit it? |
|------|------------|------------------|
| `PLAN.md` | This plan. | No |
| `reference.py` | The **authoritative** implementation of the data rules, in Python (standard library only). It prints "checksum lines". | No |
| `expected.txt` | The output of `python3 reference.py ~/Downloads/personal-data`: 107 lines. | No |

The data export is unzipped at `~/Downloads/personal-data/` (the zip is
`~/Downloads/snoo.zip`). Do not move, copy or edit it.

When this plan and `reference.py` seem to disagree, `reference.py` wins. Read
it before starting step 1. It is short.

## 1. Goal

One page, `index.html`, that the user opens by double-clicking it (a
`file://` URL) in Chrome or Safari. They pick the export folder and the page
shows:

1. A **summary** of headline numbers.
2. A **sleep chart**: one row per night, a bar for each stretch the baby spent
   in the Snoo, coloured by how hard the Snoo was soothing.
3. A **night detail** panel when a night is clicked.
4. **Weekly trends**: hours per night, longest stretch, sleeps per night,
   bedtime and end of night.
5. **Soothing by week**: minutes the Snoo spent at each soothing level, and how
   often it timed out.
6. A **settings history** table.
7. A small **growth** table (height and weight at birth and day 2).

## 2. Hard constraints

1. **No network.** No CDN, no `fetch` of remote URLs, no web fonts, no
   analytics. The data is a baby's health data and must never leave the
   machine.
2. **No dependencies and no build step.** Plain HTML, CSS and JavaScript. No
   npm packages, no bundler, no TypeScript, no frameworks, no chart libraries.
   Charts are hand-written SVG.
3. **Must work from `file://`.** Use classic scripts (`<script src="...">`),
   **not** ES modules (`type="module"` and `import` do not work from
   `file://` in Chrome). Do not use `fetch()` to load local files; the user
   picks them with a file input.
4. **`profile-data.csv` holds the parent's name and email.** Look at it only
   to recognise its header and skip it (section 7.2); never parse, keep or
   display it. Never display the baby's name. Never `console.log` data rows.
5. **Do not copy the export into this folder.** Do not create test fixtures
   from real rows. Do not create a git repository that is pushed anywhere.
6. **Do not use the host computer's time zone anywhere.** All local times come
   from the `timezone` column of the data, through the `localParts` helper in
   section 5.3. The check in step 1 is run with `TZ=Asia/Tokyo` to prove this.
7. Light theme only. Target screen width 1000–1400 px (a laptop). Mobile layout
   is out of scope.

## 3. Files you will create

```
snoo-viz/
  index.html     page markup + all CSS in one <style> block; loads the two scripts below
  snoo-core.js   data parsing and analysis; NO DOM access; works in Node and in the browser
  snoo-ui.js     everything that touches the DOM: loading files, rendering HTML and SVG
  check.js       Node script: runs snoo-core.js on the export and prints the checksum lines
```

`index.html` loads, at the end of `<body>`, in this order:

```html
<script src="snoo-core.js"></script>
<script src="snoo-ui.js"></script>
```

`snoo-core.js` must work in both environments. Wrap it like this:

```js
(function (root) {
  'use strict';
  // ... all code ...
  const SnooCore = { parseCSV, classifyHeader, buildModel, checksumLines,
    localParts, dayNumber, dateFromDayNumber, hm, clockFromNoon, ageLabel,
    minutesFromNoon, medianLow, LEVEL_RANK, FUSS_LEVELS, MIN, HOUR, DAY_MS };
  if (typeof module === 'object' && module.exports) module.exports = SnooCore;
  else root.SnooCore = SnooCore;
})(typeof self !== 'undefined' ? self : this);
```

`snoo-ui.js` uses `window.SnooCore`. Wrap it in an IIFE too, so nothing leaks
into the global scope.

## 4. The input data

### 4.1 Folder layout

```
personal-data/<accountId>/<babyId>/
  <id1>/baby-data.csv
  <id1>/profile-data.csv               ← parent's name and email: skip it
  <id2>/journals_data/journals_data.csv
  <id3>/sleep_data/<babyId>.csv
```

The IDs are random hex strings. Do not hard-code them.

### 4.2 `baby-data.csv`

CRLF line endings and **no trailing newline**; the last field is empty.

```
name,birthDate,sex,preemie
<name>,2030-01-01,<sex>,
```

Use only `birthDate` (`YYYY-MM-DD`). Ignore `name`, `sex` and `preemie`.

### 4.3 `journals_data.csv`

Four rows. `data` is a JSON string. Weight is in ounces (imperial) and grams
(metric). Height is in inches and centimetres. `endTime` and `note` are empty.

```
type,data,note,startTime,endTime
height,"{""heightImperial"":20,""heightMetric"":50.8}",,2030-01-03T13:30:00Z,
weight,"{""weightImperial"":134,""weightMetric"":3798.78}",,2030-01-03T13:30:00Z,
```

### 4.4 The sleep CSV (`sleep_data/*.csv`)

3,345 data rows, LF line endings, rows already sorted by `UTCTime`. Columns:

| Column | Example | Use it? |
|--------|---------|---------|
| `_id` | `"abc1…"` (the value itself contains quote characters) | No |
| `device` | a serial number | **No, never display** |
| `timezone` | `America/Los_Angeles` | Yes: the time zone for every local time. Read it from the first data row. |
| `baby` | `"abc1…"` | No |
| `age` | `-33`, `3`, `184` | **No, unreliable.** Compute ages from `birthDate`. |
| `sessionId` | `1234567890123456789` or empty | Yes. Treat it as a **string**: it is longer than JavaScript numbers can hold exactly. |
| `UTCTime` | `2030-01-01T20:30:40.334Z` | Yes: `Date.parse()` gives exact milliseconds. |
| `event` | `cry`, `activity`, `timer`, `command`, `safety_clip`, `restart`, `sticky_white_noise_updated`, `leave` | Yes (`cry`) |
| `sinceSessionStart` | ms since the session started; `-1` outside a session | Yes (first row of a session) |
| `active` | `1` while a session runs; empty on the row that closes it | Yes |
| `level` | `BASELINE`, `WEANING_BASELINE`, `LEVEL1`–`LEVEL4`, `PRETIMEOUT`, `TIMEOUT`, `ONLINE`, `OFFLINE` | Yes |
| `hold` | `on`/`off` | No |
| `downTransition` | `NONE`, `BASELINE`, … | No |
| `settings` | JSON string, e.g. `{"responsivenessLevel":"lvl0","motionLimiter":true,…}`, or `{}` | Yes (settings history) |
| `localTime` | epoch ms (**not** local time despite the name) | No |
| `category`, `note` | always empty | No |

Meaning of `level`: the Snoo rocks and plays white noise at `BASELINE`. When
the baby cries it escalates through `LEVEL1` to `LEVEL4`. If crying continues
at `LEVEL4` it goes to `PRETIMEOUT` and then `TIMEOUT`, where it stops and
waits for a parent. `WEANING_BASELINE` is baseline with weaning mode on (no
rocking). `ONLINE` is idle.

A typical session (local times):

```
04:50  activity  BASELINE  active=1  sinceSessionStart=0   ← baby put in, session starts
07:00  cry       LEVEL1    active=1                         ← fussing, Snoo escalates
07:00  cry       LEVEL2    active=1
07:01  cry       LEVEL3    active=1
07:03  activity  ONLINE    active=(empty)                   ← baby taken out, session closes
```

## 5. Core rules (`snoo-core.js`)

These rules are what `reference.py` implements. Implement them in exactly this
order. Constants: `MIN = 60000`, `HOUR = 3600000`, `MERGE_GAP_MS = 10 * MIN`,
`MIN_SLEEP_MS = 5 * MIN`.

### 5.1 CSV parser

Fields contain commas and doubled quotes inside JSON, so **never** split lines
on commas. Use this parser as is (it has been tested on this export):

```js
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += c; i += 1; continue;
    }
    if (c === '"') { inQuotes = true; i += 1; continue; }
    if (c === ',') { row.push(field); field = ''; i += 1; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      i += 1; continue;
    }
    field += c; i += 1;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  const header = rows.shift() || [];
  return rows
    .filter((r) => !(r.length === 1 && r[0] === ''))
    .map((r) => Object.fromEntries(header.map((h, j) => [h, r[j] ?? ''])));
}
```

It returns an array of objects keyed by the header names. Every value is a
string.

### 5.2 Classifying files by header

`classifyHeader(firstLine)` returns:

- `'sleep'` if the line starts with `_id,device,timezone`
- `'baby'` if it starts with `name,birthDate`
- `'journal'` if it starts with `type,data,note`
- `'profile'` if it starts with `lastName,firstName,email`
- `null` otherwise

Strip a leading BOM (`\uFEFF`) before checking.

### 5.3 Date and time helpers

Use these exactly. They never depend on the host computer's time zone.

```js
const formatters = new Map();
// Local calendar date, hour and minute of an instant in the given IANA time zone.
function localParts(ms, timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  const p = {};
  for (const { type, value } of f.formatToParts(new Date(ms))) p[type] = value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

const DAY_MS = 86400000;
// 'YYYY-MM-DD' -> integer day number; differences between day numbers are day counts.
function dayNumber(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}
function dateFromDayNumber(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}
```

`localParts` is slow-ish (`formatToParts`). Cache its results in a `Map` keyed
by `ms` inside `buildModel`.

Formatting helpers (these produce the exact text used in the checksum lines):

```js
const pad2 = (n) => String(n).padStart(2, '0');
// 40920000 -> "11h 22m"; 2880000 -> "0h 48m"
const hm = (ms) => `${Math.floor(ms / HOUR)}h ${pad2(Math.floor((ms % HOUR) / MIN))}m`;
// minutes after local noon -> clock time; 420 -> "19:00", 1110 -> "06:30"
const clockFromNoon = (m) => `${pad2((Math.floor(m / 60) + 12) % 24)}:${pad2(m % 60)}`;
// age label for a date; 160 days after birth -> "22w6d"
const ageLabel = (date, birthDate) => {
  const n = dayNumber(date) - dayNumber(birthDate);
  return `${Math.floor(n / 7)}w${n % 7}d`;
};
// minutes after local noon of an instant, in 0..1439
const minutesFromNoon = (ms, tz) => {
  const p = localParts(ms, tz);
  return ((p.hour - 12 + 24) % 24) * 60 + p.minute;   // the + 24 matters: JS % keeps the sign
};
// median_low: for an even count, the lower of the two middle values
const medianLow = (values) => {
  const s = [...values].sort((a, b) => a - b);          // numeric comparator is required
  return s[Math.floor((s.length - 1) / 2)];
};
```

### 5.4 Sessions

1. Take the sleep rows that have a non-empty `sessionId`. Group them by
   `sessionId`, keeping the order in which each `sessionId` first appears.
2. Sort each group by `Date.parse(UTCTime)` ascending (`Array.prototype.sort`
   is stable, so ties keep file order).
3. **start** = `Date.parse(first.UTCTime) - Math.max(0, Number(first.sinceSessionStart))`.
4. **end** and **reason**, checked in this order:
   1. If any row in the group has `level === 'TIMEOUT'`: end = the time of the
      **first** such row, reason `'timeout'`. (The Snoo gave up and the baby was
      taken out. The session's closing row can come 12–19 hours later, so it
      must not be used.)
   2. Otherwise, the first row **after the first row** whose `active === ''`:
      end = its time, reason `'closed'`.
   3. Otherwise: end = the last row's time, reason `'open'`.
5. **Drop** the session if `localParts(start, tz).date < birthDate` (string
   comparison works for `YYYY-MM-DD`). These are setup sessions from before the
   baby was born. Count them as `preBirthDropped`.
6. **kept rows** = the group's rows whose time is `<= end`.
7. Over consecutive kept rows `a`, `b`:
   - `levelMs[a.level] += time(b) - time(a)` (add even when the difference is 0).
   - If `time(b) > time(a)`, add a **segment** `{ start: time(a), end: time(b), level: a.level }`.
8. **cries** = number of kept rows with `event === 'cry'`.
9. **maxLevel** = the highest rank among kept rows' `level`, using
   `LEVEL_RANK = { LEVEL1: 1, LEVEL2: 2, LEVEL3: 3, LEVEL4: 4 }`; any other
   level ranks 0.
10. Sort all kept sessions by `start` ascending.

Expected: 2 dropped, 363 kept (298 closed, 62 timeout, 3 open), 2,415 segments.

### 5.5 Sleeps (merging sessions)

1. Go through sessions in start order. If there is a current sleep and
   `session.start - currentSleep.end < MERGE_GAP_MS`, merge: `currentSleep.end
   = Math.max(currentSleep.end, session.end)` and append the session to
   `currentSleep.parts`. Otherwise start a new sleep `{ start, end, parts:
   [session] }`.
   (Back-to-back sessions are Snoo restarts or quick resettles.)
2. Then **drop** sleeps where `end - start < MIN_SLEEP_MS`.
3. For each remaining sleep compute:
   - `dur = end - start`
   - `cries` = sum of parts' cries
   - `maxLevel` = max of parts' maxLevel
   - `timedOut` = some part has reason `'timeout'`
   - `nightOf`: with `p = localParts(start, tz)`, `p.date` if `p.hour >= 12`,
     otherwise the day before (`dateFromDayNumber(dayNumber(p.date) - 1)`). A
     sleep starting at 02:00 on the 20th belongs to the night of the 19th.
   - `kind`: `'day'` if `7 <= p.hour < 17`, otherwise `'night'`.
   - `ageDays = dayNumber(nightOf) - dayNumber(birthDate)`, `week = Math.floor(ageDays / 7)`.

Expected: 300 sleeps after merging (39 with more than one part), 7 dropped as
short, 293 final (284 night, 9 day), 54 timed out, 1,215 cries.

### 5.6 Nights

A **night** groups the sleeps with `kind === 'night'` by `nightOf`, in start
order. **Only night-kind sleeps count toward night statistics.** Day sleeps
still appear on the sleep chart.

For each night:

- `total` = sum of its sleeps' `dur`
- `longest` = max `dur`
- `count` = number of sleeps
- `bed` = `minutesFromNoon(start)` of the **first** of its sleeps whose local
  start hour is `>= 17`; `null` if there is none
- `wake` = `minutesFromNoon(end)` of its **last** sleep
- `cries` = sum of cries; `timeouts` = number of its sleeps with `timedOut`
- `levelMs` = sum of `levelMs` over all parts of all its sleeps

The night **range** runs from the earliest to the latest night that has data,
every calendar date included. Expected: 186 dates,
170 with data, 16 without.

### 5.7 Weeks

Group nights by `week = Math.floor((dayNumber(night.date) - dayNumber(birthDate)) / 7)`.
For each week, in ascending order:

- `nights` = number of nights
- `total`, `longest`, `count`, `wake` = `medianLow` of the nights' values
- `bed` = `medianLow` of the non-null `bed` values, or `null` if none
- `cries`, `timeouts` = **sums** over the nights
- `fussMs` = sum of the nights' `levelMs` for each of `LEVEL1`, `LEVEL2`,
  `LEVEL3`, `LEVEL4`, `PRETIMEOUT` (call this list `FUSS_LEVELS`)

### 5.8 Settings history

Go through **all** sleep rows **in file order** (not only session rows). Skip
rows whose `settings` is `''` or `'{}'`. Parse the JSON. If it differs from the
previous parsed settings (compare every key of both objects with `===`),
record a change: `{ ms, date: localParts(ms).date, day: dayNumber(date) -
dayNumber(birthDate), initial, changes: [{ key, from, to }] }`. The first
record is the initial settings (`initial: true`). Expected: 7 records,
the first one 14 days before birth.

### 5.9 Journal

Parse `journals_data.csv`. Sort the rows by `startTime`, then by `type` (plain
string comparison). Parse `data` with `JSON.parse`. Local date = `localParts(Date.parse(startTime), tz).date`.

### 5.10 `buildModel` and the model shape

```js
buildModel({ sleepText, babyText, journalText, birthDate })
```

- `sleepText` is required. `birthDate` (a `YYYY-MM-DD` string) overrides
  `babyText`; at least one of them is required. `journalText` is optional.
- Throw an `Error` with a plain-English message if a required input is
  missing or the sleep CSV has no session rows.

Return a plain object:

```js
{
  timeZone, birthDate, preBirthDropped,
  sessions,           // section 5.4, each { id, start, end, reason, cries, maxLevel, levelMs, segments }
  afterMergeCount, mergedCount, droppedShortCount,
  sleeps,             // section 5.5, final list, each { index, start, end, dur, parts, cries, maxLevel, timedOut, nightOf, kind, ageDays, week }
  nights,             // section 5.6, only nights with data, ascending date: { date, ageDays, week, sleeps, total, longest, count, bed, wake, cries, timeouts, levelMs }
  nightDates,         // every date from first to last night, ascending
  weeks,              // section 5.7, ascending: { week, nights, total, longest, count, bed, wake, cries, timeouts, fussMs }
  settingsChanges,    // section 5.8
  journal,            // section 5.9: [{ startTime, date, type, data }]
  longest,            // the sleep with the greatest dur; on a tie the earlier one
  firstAtLeast,       // { 4: sleep|null, 6: …, 8: …, 10: …, 11: … }: first sleep (by start) with dur >= that many hours
  levelMsTotal,       // sum of levelMs over all kept sessions (section 5.4, before merging/dropping)
}
```

### 5.11 `checksumLines(model)`

Returns an array of strings that must be **byte-identical** to the lines
`reference.py` prints, in the same order. Read `reference.py` for each line's
exact format. Things to get right:

- `levelMinutes.<LEVEL>` lines: keys in sorted order, `Math.floor(ms / MIN)`.
- `sleep[i]=` lines: indexes 0–4 and the last three. Local timestamps are
  `YYYY-MM-DDTHH:MM`. `timedOut yes|no`.
- `sleep.dst=` lines: every sleep whose `nightOf` is the night US daylight
  saving time ended in the export's year (it tests time-zone handling; the
  exact date is a constant in `snoo-core.js`).
- `nights.missing=`: age labels of dates without a night, joined with `,`.
- `week.N=` and `fuss.N=` lines: the formats in `reference.py`; `bed -` when
  `bed` is null.
- `settings.N=`: the initial record lists every key sorted as `key=<JSON>`;
  later records list only changed keys, sorted, as `key <oldJSON>-><newJSON>`
  (use `JSON.stringify`, and `null` for a missing key).
- `journal.N=`: `startTime type` followed by the data keys, sorted, as
  `key=value` (numbers printed as JavaScript prints them).

## 6. Step 1: `check.js`, and the gate before any UI work

`check.js` (Node 22, no packages):

1. Takes the export folder as `process.argv[2]`.
2. Walks it recursively (`fs.readdirSync` with `withFileTypes`), collects every
   file path, and **sorts the paths**.
3. Picks the first path whose base name is `baby-data.csv`, the first whose
   base name is `journals_data.csv`, and the first `.csv` whose parent folder is
   named `sleep_data`.
4. Reads those three files as UTF-8, calls `SnooCore.buildModel(...)`, and
   prints `checksumLines(model).join('\n')` followed by one newline.

**Gate.** Do not start on the page until all three of these print nothing:

```sh
cd ~/Downloads/snoo-viz
node check.js ~/Downloads/personal-data | diff - expected.txt
TZ=Asia/Tokyo node check.js ~/Downloads/personal-data | diff - expected.txt
python3 reference.py ~/Downloads/personal-data | diff - expected.txt
```

If a line differs, compare that rule with `reference.py` and fix
`snoo-core.js`. Never edit `expected.txt` or `reference.py` to make the diff
pass. If you believe `reference.py` is wrong, stop and report it.

## 7. The page

### 7.1 Overall layout and style

- `<body>`: margin 0, background `#f8fafc`, text `#0f172a`, font
  `system-ui, -apple-system, "Segoe UI", sans-serif`, 14px.
- A single `<main>` column: `max-width: 1100px; margin: 0 auto; padding: 24px`.
- Each section is a white card: background `#fff`, border `1px solid
  #e2e8f0`, radius 8px, padding 16px 20px, margin-bottom 16px, with an `<h2>`
  of 16px.
- Numbers use `font-variant-numeric: tabular-nums`.
- All SVGs use a `viewBox` and `width="100%"` so they scale with the card;
  never fixed pixel widths. SVG text: font-size 10–11, fill `#475569`.
- Build HTML and SVG as strings and assign them with `innerHTML`. Every piece
  of text from the data that goes into HTML must go through an `escapeHTML`
  helper (replace `& < > " '`). In practice the data holds only dates,
  numbers and setting names, but escape anyway.

Section order inside `<main>`:

1. `<header>`: `<h1>Snoo sleep</h1>` and the load card (7.2).
2. A short "About this data" note (7.3).
3. Summary (7.4)
4. Sleep chart (7.5) and, directly under it, the night detail panel (7.6)
5. Weekly trends (7.7)
6. Soothing by week (7.8)
7. Settings history (7.9)
8. Growth (7.10)
9. Footer, small grey text: "Everything stays in this browser tab. Nothing is
   uploaded. Reload the page to clear it."

Before data is loaded, show only the header, the load card and the footer.

### 7.2 Loading

The load card contains:

- Text: "Choose the unzipped Snoo export folder (the one named
  `personal-data`)."
- `<input type="file" id="pick-folder" webkitdirectory multiple>` labelled
  **Choose folder**.
- Text "or choose the CSV files" and `<input type="file" id="pick-files"
  accept=".csv,text/csv" multiple>` labelled **Choose files**.
- A hidden error box (`role="alert"`, red text `#b91c1c` on `#fef2f2`).
- A hidden birth-date prompt: `<input type="date" id="birth-date">` and a
  **Continue** button.

When either input changes:

1. For each chosen file, read only its first 200 bytes
   (`await file.slice(0, 200).text()`), take the text up to the first `\n`,
   and `classifyHeader` it. Ignore `'profile'` and `null` files and do not read
   them further.
2. If there is no `'sleep'` file, show the error "No Snoo sleep file found.
   Choose the personal-data folder, or the CSV in its sleep_data folder." and
   stop.
3. If there is more than one sleep file, use the first by
   `webkitRelativePath || name` sort order and show a note: "This export has
   more than one sleep file; showing the first."
4. Read the sleep, baby and journal files fully with `file.text()`.
5. If there is no baby file, show the birth-date prompt. When the user presses
   Continue with a date, use it as `birthDate`.
6. Call `SnooCore.buildModel(...)` inside `try/catch`. On error show
   `error.message` in the error box. Never let an exception go uncaught.
7. On success: hide the load card's inputs, replace them with "Loaded N
   nights (first – last). [Load another]" where the link reloads the page, and
   render every section.

### 7.3 About this data

One paragraph, grey (`#475569`):

> The Snoo records time spent in the bassinet, not sleep itself, and naps
> mostly happened elsewhere, so this shows nights. Back-to-back sessions less
> than 10 minutes apart count as one sleep, and stretches under 5 minutes are
> left out. Ages are counted from the birth date. Grey rows are nights with no
> Snoo data.

### 7.4 Summary

A CSS grid of 6 cards (`grid-template-columns: repeat(3, 1fr)`, gap 12px).
Each card has a small grey label, a big value (24px, weight 600), and a grey
sub-line. The table shows what each card holds and its expected value for this
export:

| Label | Value | Sub-line | Expected |
|-------|-------|----------|----------|
| Nights recorded | `withData of inRange` | `first date – last date` formatted "Feb 3 – Aug 4, 2030" | 170 of 186 |
| Longest sleep | `hm(longest.dur)` | `week W · <date of nightOf>` | 12h 07m, week 23 |
| First 6-hour stretch | `week W` from `firstAtLeast[6].week` | `hm(dur) on <date>` | week 7, 6h 03m |
| First 10-hour stretch | `week W` from `firstAtLeast[10].week` | `hm(dur) on <date>` | week 12, 10h 46m |
| Typical night lately | `hm(medianLow(totals))` over nights whose date is within 27 days of the last night (last − 27 ≤ date ≤ last) | `bed ~HH:MM · up ~HH:MM` (medianLow of those nights' non-null bed, and of wake, via `clockFromNoon`) | 11h 26m, bed ~18:53, up ~06:21 (28 nights) |
| Cries | total cries across all sleeps | `N sleeps ended with the Snoo timing out` | 1,215; 54 |

If a `firstAtLeast` entry is null, show "—" and the sub-line "not reached".

Format dates for people with
`new Date(dayNumber(d) * DAY_MS).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })`
(add `year: 'numeric'` where a year is wanted). The `timeZone: 'UTC'` matters:
these are calendar dates, not instants.

### 7.5 Sleep chart

The centrepiece. One SVG, built in a function `renderSleepChart(model)`.

**Geometry** (viewBox units):

```
W = 1000; LEFT = 110; RIGHT = 10; TOP = 28; BOTTOM = 24
PLOT_W = W - LEFT - RIGHT           // 880
ROW = 4; PITCH = 5                  // 4 high, 1 gap
rows = every date from min(nightOf of all sleeps) to max(nightOf of all sleeps)
H = TOP + rows.length * PITCH + BOTTOM
x(m) = LEFT + (m / 1440) * PLOT_W   // m = minutes after the row's noon, 0..1440
rowY(i) = TOP + i * PITCH
```

Each row covers noon of its night-of date to noon the next day. Expected: 186
rows, H = 982.

**Position of an instant within a row** (DST-safe; do not compute from ms
differences):

```js
function posInRow(ms, nightOf, tz) {
  const p = localParts(ms, tz);
  const m = (dayNumber(p.date) - dayNumber(nightOf)) * 1440 + p.hour * 60 + p.minute - 720
          + (ms % 60000) / 60000;           // seconds as a fraction of a minute
  return Math.max(0, Math.min(1440, m));    // clip to the row
}
```

**Layers, drawn in this order:**

1. **Week bands**: for each row, a background rect across the plot, filled
   `#ffffff` when the row's week number (`Math.floor(ageDays / 7)`) is even
   and `#f8fafc` when it is odd. (The first row is day 2, so the first band is
   shorter than 7 rows.)
2. **No-data rows**: a rect across the plot, fill `#e2e8f0`, for every row date
   on which no sleep (of either kind) has that `nightOf`.
3. **Grid**: vertical lines at m = 0, 120, 240, …, 1440, stroke `#e2e8f0`. The
   midnight line (m = 720) uses stroke `#94a3b8`. Labels at the top (y = 18) and
   bottom (y = H − 8), centred, text `clockFromNoon(m % 1440)` (for m = 1440
   that gives "12:00").
4. **Week lines and labels**: at each row whose age in days is a multiple of
   7, a horizontal line across the plot at `rowY(i) - 0.5`, stroke `#cbd5e1`,
   and a label at `x = LEFT - 8`, `text-anchor="end"`, baseline
   `rowY(i) + 8`: `wk N`. On every 4th week append the date: `wk 12 · Feb 3`.
5. **Sleeps.** For each sleep, row `i` = index of its `nightOf` in `rows`. For
   each part:
   - a rect from `posInRow(part.start)` to `posInRow(part.end)`, y `rowY(i)`,
     height `ROW`, fill `LEVEL_COLORS.BASELINE`;
   - then for each segment of the part, a rect from `posInRow(seg.start)` to
     `posInRow(seg.end)` filled with `LEVEL_COLORS[seg.level]`
     (`LEVEL_COLORS.OTHER` when the level is not in the map). Width is
     `Math.max(0.6, x2 - x1)` so short bursts of soothing stay visible.
   - if `part.reason === 'timeout'`: a rect 2 wide, centred on
     `posInRow(part.end)`, height `ROW + 2`, y `rowY(i) - 1`, fill `#0f172a`.
   - Leave the gaps between parts of a merged sleep empty.
6. **Hit targets**: for each sleep, one transparent rect
   (`fill="transparent"`, `style="cursor:pointer"`) from its first part's start
   to its last part's end, y `rowY(i) - 0.5`, height `PITCH`, with
   `data-night="<nightOf>"` and a `<title>` child for the native tooltip:

   ```
   Night of Mon, Feb 3 · week 23 day 1
   19:02 → 07:00 · 11h 58m
   Cried 0× · highest level – · no timeout · 1 session
   ```

   (highest level shows `–` for 0, otherwise the number; `timed out` or `no
   timeout`; `N session(s)`; day sleeps add ` · daytime` to the first line).
   Also one transparent hit rect per row (full plot width, drawn **before** the
   sleep hit rects) with `data-night` so clicking an empty part of a row works.
   Rows with no data get no hit rect.
7. **Settings markers**: for each settings change with `day >= 0` whose date
   is within the rows, a small dark triangle in the left gutter at
   `x = LEFT - 4` pointing right, on that row, with a `<title>` describing the
   change (same text as the settings table, 7.9).

**Colours** (`LEVEL_COLORS`, defined once in `snoo-ui.js`):

| Level | Colour | Legend label |
|-------|--------|--------------|
| `BASELINE` | `#60a5fa` | Calm |
| `WEANING_BASELINE` | `#818cf8` | Calm (weaning mode) |
| `LEVEL1` | `#fde047` | Soothing 1 |
| `LEVEL2` | `#fdba74` | Soothing 2 |
| `LEVEL3` | `#f97316` | Soothing 3 |
| `LEVEL4` | `#dc2626` | Soothing 4 |
| `PRETIMEOUT` | `#7f1d1d` | About to time out |
| `OTHER` | `#94a3b8` | (not in legend) |
| timeout mark | `#0f172a` | Timed out (Snoo stopped) |
| no-data row | `#e2e8f0` | No data |

Above the SVG, a legend: an inline row of 12×12 swatches with labels, in table
order (skip `OTHER`).

**Interaction:** one `click` listener on the SVG. Find
`event.target.closest('[data-night]')`; if found, render the night detail
(7.6) for that date and scroll it into view (`scrollIntoView({ block:
'nearest', behavior: 'smooth' })`). Highlight the selected row with a rect
stroked `#0f172a` (1px, no fill) across the plot. Only one row is highlighted
at a time.

### 7.6 Night detail panel

A card under the chart, hidden until a night is clicked. Content:

- Heading: `Night of Monday, February 3 · week 23 day 1` and a **Close**
  button that hides the panel and removes the highlight.
- A table with one row per sleep with that `nightOf` (both kinds), in start
  order. Columns: Start (HH:MM), End (HH:MM), Length (`hm`), Sessions (parts
  count), Cries, Highest level (`–` or 1–4), Timed out ("Yes" or empty), Kind
  ("Night" or "Day").
- A footer row for night-kind sleeps: "Night total" with `hm(total)`, the
  summed cries and timeouts.
- Under the table, a "Time at each level" line for the whole row:
  `Calm 10h 41m · Soothing 1 0h 12m · …`, listing only levels with at least one
  minute, in the order of the colour table, each preceded by its swatch.
  Compute it from the parts' `levelMs` of every sleep in the row.
- If the date has no sleeps, the panel says "No Snoo data for this night."

### 7.7 Weekly trends

A 2×2 grid (`grid-template-columns: 1fr 1fr`, gap 16px) of four line charts,
built by one reusable function:

```js
lineChart({ title, weeks, series: [{ name, color, values }], yDomain, yTicks, yFormat, invertY, settingsChanges })
```

Each chart: viewBox `480 × 220`, margins left 44, right 12, top 26, bottom 30.

- **x**: week number, from the first to the last week in `model.weeks`.
  Ticks and labels `wk N` every 4 weeks (0, 4, 8, …). Light vertical grid on
  those ticks.
- **y**: from `yDomain`, horizontal grid lines and labels at `yTicks`,
  formatted with `yFormat`.
- **Series**: a `<polyline>` (stroke width 2, no fill) through the weeks that
  have a value, and a circle (r 3) at each point with a `<title>`: `Week N (K
  nights): <formatted value>`. If a week is missing or its value is null, break
  the line there (start a new polyline).
- **Settings markers**: for each settings change with `day >= 0`, a dashed
  vertical line (`stroke="#94a3b8" stroke-dasharray="3 3"`) at
  `x(day / 7)` with a `<title>` describing the change.
- Title text at the top left (font-size 12, weight 600, fill `#0f172a`).
- A legend at the top right when there is more than one series.

The four charts:

| Title | Series (colour) | Values | yDomain | yTicks | yFormat |
|-------|-----------------|--------|---------|--------|---------|
| Hours in the Snoo per night | Median (`#2563eb`) | `week.total / HOUR` | 0–13 | 0, 2, 4, …, 12 | `${v}h` |
| Longest stretch | Median (`#2563eb`) | `week.longest / HOUR` | 0–13 | 0, 2, 4, …, 12 | `${v}h` |
| Sleeps per night | Median (`#2563eb`) | `week.count` | 0 to max(4, largest value) | each integer | `${v}` |
| Bedtime and end of night | Bedtime (`#6366f1`), End of night (`#f59e0b`) | `week.bed`, `week.wake` (minutes after noon) | from `floor(min/60)*60` to `ceil(max/60)*60` over both series | every 120 minutes in that range | `clockFromNoon(v)` |

For the bedtime chart set `invertY: true` so earlier times are at the **top**
(18:00 at the top, 07:00 at the bottom), matching the sleep chart where time
runs downward through the night. For the other charts larger values are higher.

Point tooltips use `hm(ms)` for the first two charts and `clockFromNoon` for
the bedtime chart.

### 7.8 Soothing by week

One SVG, viewBox `1000 × 260`, margins left 44, right 12, top 30, bottom 30.

- One stacked bar per week in `model.weeks`. Stack, bottom to top:
  `LEVEL1, LEVEL2, LEVEL3, LEVEL4, PRETIMEOUT`, each with its level colour.
  Each segment's height = **average minutes per night** =
  `week.fussMs[level] / MIN / week.nights`.
- Bar width = 70% of the slot width (`PLOT_W / weeks.length`), centred in the
  slot.
- y axis from 0 to the tallest bar's total rounded up to a multiple of 10;
  grid lines and labels every 10 minutes (`${v}m`); if that gives more than 8
  lines, use every 20.
- x labels `wk N` every 2 weeks, centred under the bar.
- Above each bar with `week.timeouts > 0`: text `N×` (font-size 10, fill
  `#7f1d1d`, centred, 4 units above the bar).
- A `<title>` on each bar's group: `Week N (K nights): 23 min soothing per
  night (L1 12, L2 6, L3 3, L4 2, pre-timeout 0), 3 timeouts`.
- Card title: "Soothing per night (average minutes) and timeouts". Under the
  chart, a legend with the five soothing colours and "N× = sleeps that ended
  with the Snoo timing out".

What you should see: the tallest bar at week 0 (about 90 minutes), the next
tallest at weeks 17 and 21 (about 50), most other weeks between about 15 and
37, and the lowest at weeks 9, 11, 25 and 26 (under 7). Week 23 is all
yellow (Soothing 1 only). The y axis runs 0–90 with lines every 20.

### 7.9 Settings history

A table: Date (e.g. "Feb 3, 2030"), Age (`week W day D`, or "before birth"
when `day < 0`), Change.

Change text:

- Initial record: "Initial settings: " then every setting as `Label value`,
  joined with ", ".
- Later records: `Label: from → to` for each changed key, joined with "; ".

Labels: `responsivenessLevel` → Responsiveness, `minimalLevelVolume` →
Baseline volume, `soothingLevelVolume` → Soothing volume, `minimalLevel` →
Minimum level, `motionLimiter` → Motion limiter, `weaning` → Weaning mode,
`carRideMode` → Car ride mode. Any other key: show it as is.

Values: `true` → On, `false` → Off; strings of the form `lvlN` → `N` with a
real minus sign for negatives (`lvl-2` → `−2`, `lvl0` → `0`, `lvl1` → `+1`);
`baseline` → Baseline; anything else as is. `null` → "—".

Expected rows: before birth (initial); day 2 baseline volume 0 → −2; day 3 back
to 0; day 78 motion limiter On → Off; day 103 Off → On; day 148 responsiveness
0 → −2; day 169 weaning mode Off → On.

### 7.10 Growth

Only when journal rows exist. Group rows by `startTime` (one table row per
group, in order). Columns: Date ("Feb 1, 2030"), Age (`day N`), Weight,
Height.

- Weight: `(weightMetric / 1000).toFixed(2)` kg, then in grey `(L lb O oz)`
  where `L = Math.floor(weightImperial / 16)`, `O = weightImperial % 16`.
- Height: `heightMetric.toFixed(1)` cm, then in grey `(heightImperial in)`.

Expected: two rows — day 0 and day 2 — holding the birth and day-2
measurements from the journal.

## 8. Implementation order

Do the steps in order. Finish and check each before starting the next.

1. **`snoo-core.js` and `check.js`.** Pass the gate in section 6. Nothing else
   until all three diffs are empty.
2. **`index.html` skeleton and loading (7.1–7.3).** Temporarily render
   `checksumLines(model).join('\n')` in a `<pre>` after loading, and confirm in
   the browser that it matches `expected.txt`. Remove the `<pre>` afterwards.
   Test: folder picker; picking only the sleep CSV (should ask for the birth
   date); picking an unrelated CSV (should show the error).
3. **Summary (7.4).** Check the expected values.
4. **Sleep chart (7.5).**
5. **Night detail (7.6).**
6. **Weekly trends (7.7).**
7. **Soothing by week (7.8).**
8. **Settings history and growth (7.9, 7.10).**
9. **Final check (section 9).**

Keep functions small and named after what they render: `renderSummary`,
`renderSleepChart`, `renderNightDetail`, `lineChart`, `renderTrends`,
`renderSoothing`, `renderSettings`, `renderGrowth`. No global mutable state
except one `state` object in `snoo-ui.js` (`{ model, selectedNight }`).

## 9. Final check

Run all of these and fix anything that fails.

**Data:**

```sh
cd ~/Downloads/snoo-viz
node check.js ~/Downloads/personal-data | diff - expected.txt
TZ=Asia/Tokyo node check.js ~/Downloads/personal-data | diff - expected.txt
```

Both print nothing.

**Browser** (open `index.html` by double-clicking it, so the URL starts with
`file://`; test in Chrome and Safari; keep the developer console open):

- [ ] No console errors or warnings from your code, before or after loading.
- [ ] The Network tab shows no requests except the page's own three files.
- [ ] Summary shows 170 of 186 nights, 12h 07m (week 23), week 7, week 12,
      11h 26m (bed ~18:53, up ~06:21), 1,215 cries / 54 timeouts.
- [ ] The sleep chart has 186 rows. In weeks 0–4 most rows have 2–4 short bars
      between about 21:00 and 07:00 with plenty of yellow, orange and red.
      Grey no-data rows are scattered through weeks 5–11. From week 12, nearly
      every row is one long bar from about 19:30 to 06:30, starting a little
      earlier each week (about 18:45 by week 26). The bars turn indigo from
      week 24 (weaning mode, day 169).
- [ ] The row for the night DST ends shows a bar from about 18:45
      to 05:07 and a short one from about 05:33 to 06:41 (in local clock
      time).
- [ ] Hovering a bar shows its tooltip. Clicking a bar or an empty part of a
      row opens the night detail; Close hides it; the highlight moves when
      another night is clicked.
- [ ] Weekly trends: hours per night jumps from about 8h (week 11) to about 10h
      (week 12); longest stretch dips at week 15 (7h 55m); bedtime runs from
      about 21:30–23:00 in the first weeks to about 18:45; dashed settings lines
      appear at weeks 11, 14, 21 and 24 (plus two at week 0).
- [ ] Soothing chart matches the description at the end of 7.8.
- [ ] Settings table has the 7 expected rows; growth table the 2 expected
      rows.
- [ ] Picking only the sleep CSV asks for a birth date, and after entering
      the real birth date the page shows the same numbers.
- [ ] Nowhere on the page is the baby's name, the parent's name or email, or
      the device serial.
- [ ] Resize the window between 1000 and 1400 px wide: charts scale, nothing
      overlaps.

## 10. Common mistakes to avoid

- Splitting CSV lines on commas. The `settings` and `data` columns contain
  commas inside quotes.
- Converting `sessionId` to a number (it loses precision). Keep it a string.
- Using `new Date(y, m, d)`, `getHours()`, `getDate()`,
  `toLocaleString()` without `timeZone`, or `toISOString().slice(0, 10)` on an
  instant. All of these use the host's time zone or UTC instead of the data's.
  Use `localParts`.
- Using `%` on a negative number and expecting a positive result.
- Sorting numbers with `.sort()` and no comparator (it sorts as strings).
- Ending a session at its closing `ONLINE` row after a `TIMEOUT` (produces
  19-hour "sleeps").
- Using the `age` or `localTime` columns.
- Using `type="module"`, `import`, or `fetch()` for local files.
- Fixed pixel widths on SVGs.
- Adding features that aren't in this plan (zip loading, export, dark mode,
  multiple babies, editing). Finish the plan first; suggest extras afterwards.

## 11. Out of scope

Loading the `.zip` directly, saving or exporting anything, more than one baby,
mobile layout, dark mode, printing, localisation, and any server.
