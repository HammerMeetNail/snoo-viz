/* snoo-core.js — Snoo export parsing and analysis.
 * No DOM access. Works in the browser (window.SnooCore) and in Node.
 * All rules mirror reference.py; when in doubt, reference.py wins. */
(function (root) {
  'use strict';

  const MIN = 60000;
  const HOUR = 3600000;
  const DAY_MS = 86400000;
  const MERGE_GAP_MS = 10 * MIN;
  const MIN_SLEEP_MS = 5 * MIN;
  const LEVEL_RANK = { LEVEL1: 1, LEVEL2: 2, LEVEL3: 3, LEVEL4: 4 };
  const FUSS_LEVELS = ['LEVEL1', 'LEVEL2', 'LEVEL3', 'LEVEL4', 'PRETIMEOUT'];

  // --- 5.1 CSV parser (used as-is from the plan) --------------------------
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

  // --- 5.2 File classification by header line -----------------------------
  function classifyHeader(firstLine) {
    if (firstLine.charCodeAt(0) === 0xfeff) firstLine = firstLine.slice(1);
    if (firstLine.startsWith('_id,device,timezone')) return 'sleep';
    if (firstLine.startsWith('name,birthDate')) return 'baby';
    if (firstLine.startsWith('type,data,note')) return 'journal';
    if (firstLine.startsWith('lastName,firstName,email')) return 'profile';
    return null;
  }

  // --- 5.3 Date and time helpers (never use the host time zone) -----------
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

  // 'YYYY-MM-DD' -> integer day number; differences between day numbers are day counts.
  function dayNumber(isoDate) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / DAY_MS;
  }
  function dateFromDayNumber(n) {
    return new Date(n * DAY_MS).toISOString().slice(0, 10);
  }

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
    return ((p.hour - 12 + 24) % 24) * 60 + p.minute; // the + 24 matters: JS % keeps the sign
  };
  // median_low: for an even count, the lower of the two middle values
  const medianLow = (values) => {
    const s = [...values].sort((a, b) => a - b); // numeric comparator is required
    return s[Math.floor((s.length - 1) / 2)];
  };

  // Settings equality with Python dict semantics (key sets and scalar values).
  function settingsEqual(a, b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      const va = a[k];
      const vb = b[k];
      if (va === vb) continue;
      if (va !== null && vb !== null && typeof va === 'object' && typeof vb === 'object') {
        if (JSON.stringify(va) === JSON.stringify(vb)) continue;
      }
      return false;
    }
    return true;
  }

  // --- 5.10 buildModel -----------------------------------------------------
  function buildModel({ sleepText, babyText, journalText, birthDate }) {
    if (!sleepText) throw new Error('No Snoo sleep data file was loaded. Choose the personal-data folder, or the CSV in its sleep_data folder.');

    let birth = birthDate || null;
    if (!birth && babyText) {
      const babyRows = parseCSV(babyText);
      if (babyRows.length) birth = babyRows[0].birthDate || null;
    }
    if (!birth) throw new Error('A birth date is needed: choose the folder with baby-data.csv, or enter the birth date.');

    const sleepRows = parseCSV(sleepText);
    if (!sleepRows.length) throw new Error('The Snoo sleep file has no data rows.');
    if (!sleepRows.some((r) => r.sessionId)) throw new Error('The Snoo sleep file has no session rows.');
    const tz = sleepRows[0].timezone;

    // localParts is slow-ish: cache by ms for the duration of this model.
    const lpCache = new Map();
    const lp = (ms) => {
      let v = lpCache.get(ms);
      if (!v) { v = localParts(ms, tz); lpCache.set(ms, v); }
      return v;
    };
    const noonMin = (ms) => {
      const p = lp(ms);
      return ((p.hour - 12 + 24) % 24) * 60 + p.minute;
    };
    const t = (row) => Date.parse(row.UTCTime);

    // --- 5.4 Sessions ---
    const groups = new Map(); // preserves first-appearance order of sessionId
    for (const r of sleepRows) {
      if (!r.sessionId) continue;
      let g = groups.get(r.sessionId);
      if (!g) groups.set(r.sessionId, (g = []));
      g.push(r);
    }
    const sessions = [];
    let preBirthDropped = 0;
    for (const [id, events] of groups) {
      events.sort((a, b) => t(a) - t(b)); // stable: ties keep file order
      const first = events[0];
      const start = t(first) - Math.max(0, Number(first.sinceSessionStart) || 0);
      let end = null;
      let reason = null;
      for (const e of events) {
        if (e.level === 'TIMEOUT') { end = t(e); reason = 'timeout'; break; }
      }
      if (end === null) {
        for (let i = 1; i < events.length; i++) {
          if (events[i].active === '') { end = t(events[i]); reason = 'closed'; break; }
        }
      }
      if (end === null) { end = t(events[events.length - 1]); reason = 'open'; }
      if (lp(start).date < birth) { preBirthDropped++; continue; }

      const kept = events.filter((e) => t(e) <= end);
      const levelMs = {};
      const segments = [];
      for (let i = 0; i + 1 < kept.length; i++) {
        const a = kept[i];
        const b = kept[i + 1];
        const dt = t(b) - t(a);
        levelMs[a.level] = (levelMs[a.level] || 0) + dt; // add even when the difference is 0
        if (dt > 0) segments.push({ start: t(a), end: t(b), level: a.level });
      }
      let cries = 0;
      let maxLevel = 0;
      for (const e of kept) {
        if (e.event === 'cry') cries++;
        const rank = LEVEL_RANK[e.level] || 0;
        if (rank > maxLevel) maxLevel = rank;
      }
      sessions.push({ id, start, end, reason, cries, maxLevel, levelMs, segments });
    }
    sessions.sort((a, b) => a.start - b.start);

    // --- 5.5 Sleeps (merging sessions) ---
    const merged = [];
    for (const s of sessions) {
      const cur = merged[merged.length - 1];
      if (cur && s.start - cur.end < MERGE_GAP_MS) {
        cur.end = Math.max(cur.end, s.end);
        cur.parts.push(s);
      } else {
        merged.push({ start: s.start, end: s.end, parts: [s] });
      }
    }
    const afterMergeCount = merged.length;
    const mergedCount = merged.filter((m) => m.parts.length > 1).length;
    const droppedShortCount = merged.filter((m) => m.end - m.start < MIN_SLEEP_MS).length;
    const sleeps = merged
      .filter((m) => m.end - m.start >= MIN_SLEEP_MS)
      .map((m, index) => {
        const p = lp(m.start);
        const nightOf = p.hour >= 12 ? p.date : dateFromDayNumber(dayNumber(p.date) - 1);
        const ageDays = dayNumber(nightOf) - dayNumber(birth);
        return {
          index,
          start: m.start,
          end: m.end,
          dur: m.end - m.start,
          parts: m.parts,
          cries: m.parts.reduce((n, s) => n + s.cries, 0),
          maxLevel: m.parts.reduce((n, s) => Math.max(n, s.maxLevel), 0),
          timedOut: m.parts.some((s) => s.reason === 'timeout'),
          nightOf,
          kind: p.hour >= 7 && p.hour < 17 ? 'day' : 'night',
          ageDays,
          week: Math.floor(ageDays / 7),
        };
      });
    if (!sleeps.length) throw new Error('The Snoo data has no stretches of sleep left to show.');

    // --- 5.6 Nights (night-kind sleeps only) ---
    const byDate = new Map();
    for (const s of sleeps) {
      if (s.kind !== 'night') continue;
      let list = byDate.get(s.nightOf);
      if (!list) byDate.set(s.nightOf, (list = []));
      list.push(s);
    }
    const dataDates = [...byDate.keys()].sort();
    const nightDates = [];
    for (let n = dayNumber(dataDates[0]); n <= dayNumber(dataDates[dataDates.length - 1]); n++) {
      nightDates.push(dateFromDayNumber(n));
    }
    const nights = dataDates.map((date) => {
      const list = byDate.get(date);
      const levelMs = {};
      for (const s of list) {
        for (const part of s.parts) {
          for (const k in part.levelMs) levelMs[k] = (levelMs[k] || 0) + part.levelMs[k];
        }
      }
      const evening = list.find((s) => lp(s.start).hour >= 17) || null;
      const ageDays = dayNumber(date) - dayNumber(birth);
      return {
        date,
        ageDays,
        week: Math.floor(ageDays / 7),
        sleeps: list,
        total: list.reduce((n, s) => n + s.dur, 0),
        longest: list.reduce((n, s) => Math.max(n, s.dur), 0),
        count: list.length,
        bed: evening ? noonMin(evening.start) : null,
        wake: noonMin(list[list.length - 1].end),
        cries: list.reduce((n, s) => n + s.cries, 0),
        timeouts: list.filter((s) => s.timedOut).length,
        levelMs,
      };
    });

    // --- 5.7 Weeks ---
    const weekNights = new Map();
    const weekFuss = new Map();
    for (const night of nights) {
      let list = weekNights.get(night.week);
      if (!list) weekNights.set(night.week, (list = []));
      list.push(night);
      let fuss = weekFuss.get(night.week);
      if (!fuss) weekFuss.set(night.week, (fuss = {}));
      for (const k in night.levelMs) fuss[k] = (fuss[k] || 0) + night.levelMs[k];
    }
    const weeks = [...weekNights.keys()].sort((a, b) => a - b).map((w) => {
      const ns = weekNights.get(w);
      const beds = ns.map((n) => n.bed).filter((b) => b !== null);
      return {
        week: w,
        nights: ns.length,
        total: medianLow(ns.map((n) => n.total)),
        longest: medianLow(ns.map((n) => n.longest)),
        count: medianLow(ns.map((n) => n.count)),
        bed: beds.length ? medianLow(beds) : null,
        wake: medianLow(ns.map((n) => n.wake)),
        cries: ns.reduce((n, x) => n + x.cries, 0),
        timeouts: ns.reduce((n, x) => n + x.timeouts, 0),
        fussMs: weekFuss.get(w) || {},
      };
    });

    // --- 5.8 Settings history (all sleep rows, file order) ---
    const norm = (v) => (v === undefined ? null : v);
    const settingsChanges = [];
    let prevSettings = null;
    for (const r of sleepRows) {
      const raw = r.settings;
      if (raw === '' || raw === '{}') continue;
      let current;
      try { current = JSON.parse(raw); } catch (e) { continue; }
      if (prevSettings !== null && settingsEqual(prevSettings, current)) continue;
      const ms = t(r);
      const date = lp(ms).date;
      let initial = false;
      let changes = [];
      if (prevSettings === null) {
        initial = true;
        changes = Object.keys(current).sort().map((k) => ({ key: k, from: null, to: current[k] }));
      } else {
        const keys = [...new Set([...Object.keys(prevSettings), ...Object.keys(current)])].sort();
        for (const k of keys) {
          const from = norm(prevSettings[k]);
          const to = norm(current[k]);
          if (from !== to) changes.push({ key: k, from, to });
        }
      }
      settingsChanges.push({ ms, date, day: dayNumber(date) - dayNumber(birth), initial, changes });
      prevSettings = current;
    }

    // --- 5.9 Journal ---
    let journal = [];
    if (journalText) {
      const rows = parseCSV(journalText);
      rows.sort((a, b) =>
        a.startTime < b.startTime ? -1 : a.startTime > b.startTime ? 1
          : a.type < b.type ? -1 : a.type > b.type ? 1 : 0);
      journal = rows.map((r) => {
        let data = {};
        try { data = JSON.parse(r.data); } catch (e) { /* keep {} */ }
        return { startTime: r.startTime, date: lp(Date.parse(r.startTime)).date, type: r.type, data };
      });
    }

    // --- Headlines ---
    let longest = sleeps[0];
    for (const s of sleeps) if (s.dur > longest.dur) longest = s; // first one wins a tie
    const firstAtLeast = {};
    for (const h of [4, 6, 8, 10, 11]) {
      firstAtLeast[h] = sleeps.find((s) => s.dur >= h * HOUR) || null;
    }
    const levelMsTotal = {};
    for (const s of sessions) {
      for (const k in s.levelMs) levelMsTotal[k] = (levelMsTotal[k] || 0) + s.levelMs[k];
    }

    return {
      timeZone: tz, birthDate: birth, preBirthDropped,
      sessions,
      afterMergeCount, mergedCount, droppedShortCount,
      sleeps, nights, nightDates, weeks,
      settingsChanges, journal,
      longest, firstAtLeast, levelMsTotal,
    };
  }

  // --- 5.11 checksumLines: byte-identical to reference.py's output ---------
  function checksumLines(model) {
    const { sessions, sleeps, nights, nightDates, weeks, settingsChanges, journal, timeZone, birthDate } = model;
    const fmt = (ms) => {
      const p = localParts(ms, timeZone);
      return `${p.date}T${pad2(p.hour)}:${pad2(p.minute)}`;
    };
    const describe = (m) =>
      `nightOf ${m.nightOf} kind ${m.kind} start ${fmt(m.start)} end ${fmt(m.end)} ` +
      `dur ${hm(m.dur)} parts ${m.parts.length} cries ${m.cries} maxLevel ${m.maxLevel} ` +
      `timedOut ${m.timedOut ? 'yes' : 'no'}`;
    const json = (v) => (v === undefined ? 'null' : JSON.stringify(v));

    const out = [];
    out.push(`sessions.preBirthDropped=${model.preBirthDropped}`);
    out.push(`sessions.kept=${sessions.length}`);
    const reasons = {};
    for (const s of sessions) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
    for (const k of ['closed', 'timeout', 'open']) out.push(`sessions.endReason.${k}=${reasons[k] || 0}`);
    out.push(`sessions.segments=${sessions.reduce((n, s) => n + s.segments.length, 0)}`);

    out.push(`sleeps.afterMerge=${model.afterMergeCount}`);
    out.push(`sleeps.merged=${model.mergedCount}`);
    out.push(`sleeps.droppedShort=${model.droppedShortCount}`);
    out.push(`sleeps.final=${sleeps.length}`);
    out.push(`sleeps.night=${sleeps.filter((s) => s.kind === 'night').length}`);
    out.push(`sleeps.day=${sleeps.filter((s) => s.kind === 'day').length}`);
    out.push(`sleeps.timedOut=${sleeps.filter((s) => s.timedOut).length}`);
    out.push(`sleeps.cries=${sleeps.reduce((n, s) => n + s.cries, 0)}`);

    const lmt = model.levelMsTotal;
    for (const k of Object.keys(lmt).sort()) out.push(`levelMinutes.${k}=${Math.floor(lmt[k] / MIN)}`);

    for (let i = 0; i < 5 && i < sleeps.length; i++) out.push(`sleep[${i}]=${describe(sleeps[i])}`);
    for (let i = Math.max(0, sleeps.length - 3); i < sleeps.length; i++) out.push(`sleep[${i}]=${describe(sleeps[i])}`);
    for (const m of sleeps) if (m.nightOf === '2026-10-31') out.push(`sleep.dst=${describe(m)}`);

    out.push(`longest=${describe(model.longest)}`);
    for (const h of [4, 6, 8, 10, 11]) {
      const s = model.firstAtLeast[h];
      out.push(`firstAtLeast.${h}h=` + (s ? `${ageLabel(s.nightOf, birthDate)} ${s.nightOf} ${hm(s.dur)}` : 'none'));
    }

    out.push(`nights.first=${nights[0].date} ${ageLabel(nights[0].date, birthDate)}`);
    out.push(`nights.last=${nights[nights.length - 1].date} ${ageLabel(nights[nights.length - 1].date, birthDate)}`);
    out.push(`nights.withData=${nights.length}`);
    out.push(`nights.inRange=${nightDates.length}`);
    const have = new Set(nights.map((n) => n.date));
    out.push(`nights.missing=${nightDates.filter((d) => !have.has(d)).map((d) => ageLabel(d, birthDate)).join(',')}`);

    for (const w of weeks) {
      out.push(
        `week.${w.week}=nights ${w.nights} | total ${hm(w.total)} | longest ${hm(w.longest)} | ` +
        `sleeps ${w.count} | bed ${w.bed === null ? '-' : clockFromNoon(w.bed)} | wake ${clockFromNoon(w.wake)} | ` +
        `cries ${w.cries} | timeouts ${w.timeouts}`);
    }
    for (const w of weeks) {
      out.push(`fuss.${w.week}=` + FUSS_LEVELS.map((k) => `${k} ${Math.floor((w.fussMs[k] || 0) / MIN)}`).join(' | '));
    }

    settingsChanges.forEach((c, i) => {
      const detail = c.initial
        ? 'initial ' + c.changes.map((ch) => `${ch.key}=${json(ch.to)}`).join(' ')
        : c.changes.map((ch) => `${ch.key} ${json(ch.from)}->${json(ch.to)}`).join(' ');
      out.push(`settings.${i + 1}=${c.date} day ${c.day} ${detail}`);
    });

    journal.forEach((r, i) => {
      out.push(`journal.${i}=${r.startTime} ${r.type} ` + Object.keys(r.data).sort().map((k) => `${k}=${r.data[k]}`).join(' '));
    });

    return out;
  }

  const SnooCore = {
    parseCSV, classifyHeader, buildModel, checksumLines,
    localParts, dayNumber, dateFromDayNumber, hm, clockFromNoon, ageLabel,
    minutesFromNoon, medianLow, LEVEL_RANK, FUSS_LEVELS, MIN, HOUR, DAY_MS,
  };
  if (typeof module === 'object' && module.exports) module.exports = SnooCore;
  else root.SnooCore = SnooCore;
})(typeof self !== 'undefined' ? self : this);
