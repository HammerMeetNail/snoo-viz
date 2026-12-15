/* snoo-ui.js — everything that touches the DOM: file loading, HTML and SVG rendering. */
(function () {
  'use strict';
  const C = window.SnooCore;
  const MIN = C.MIN, HOUR = C.HOUR, DAY_MS = C.DAY_MS;
  const hm = C.hm, clockFromNoon = C.clockFromNoon, dayNumber = C.dayNumber, dateFromDayNumber = C.dateFromDayNumber;
  const FUSS_LEVELS = C.FUSS_LEVELS;

  const state = { model: null, selectedNight: null, chart: null };

  const $ = (id) => document.getElementById(id);

  // --- Small helpers -------------------------------------------------------
  function escapeHTML(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const pad2 = (n) => String(n).padStart(2, '0');

  // Calendar dates (not instants): the timeZone: 'UTC' matters.
  function personDate(iso, withYear) {
    const d = new Date(dayNumber(iso) * DAY_MS);
    const opts = { timeZone: 'UTC', month: 'short', day: 'numeric' };
    if (withYear) opts.year = 'numeric';
    return d.toLocaleDateString('en-US', opts);
  }
  function weekdayDate(iso, long) {
    return new Date(dayNumber(iso) * DAY_MS).toLocaleDateString('en-US', {
      timeZone: 'UTC', weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric',
    });
  }
  // Clock time (HH:MM) of an instant, in the data's time zone.
  function fmtClock(ms) {
    const p = C.localParts(ms, state.model.timeZone);
    return `${pad2(p.hour)}:${pad2(p.minute)}`;
  }
  const nfmt = (n) => n.toLocaleString('en-US');

  const LEVEL_COLORS = {
    BASELINE: '#60a5fa',
    WEANING_BASELINE: '#818cf8',
    LEVEL1: '#fde047',
    LEVEL2: '#fdba74',
    LEVEL3: '#f97316',
    LEVEL4: '#dc2626',
    PRETIMEOUT: '#7f1d1d',
    OTHER: '#94a3b8',
  };
  const TIMEOUT_COLOR = '#0f172a';
  const NODATA_COLOR = '#e2e8f0';
  // Legend / level order (table order, OTHER skipped in the chart legend).
  const LEVEL_ORDER = ['BASELINE', 'WEANING_BASELINE', 'LEVEL1', 'LEVEL2', 'LEVEL3', 'LEVEL4', 'PRETIMEOUT'];
  const LEVEL_NAMES = {
    BASELINE: 'Calm', WEANING_BASELINE: 'Calm (weaning mode)',
    LEVEL1: 'Soothing 1', LEVEL2: 'Soothing 2', LEVEL3: 'Soothing 3', LEVEL4: 'Soothing 4',
    PRETIMEOUT: 'About to time out', OTHER: 'Other',
  };
  function levelColor(level) { return LEVEL_COLORS[level] || LEVEL_COLORS.OTHER; }

  // --- Loading (7.2) ---------------------------------------------------------
  let pending = null; // { sleepText, journalText, birthDate } while the birth-date prompt is open

  function showError(message) {
    const box = $('load-error');
    box.textContent = message;
    box.hidden = false;
  }
  function hideError() { $('load-error').hidden = true; $('load-note').hidden = true; $('birth-prompt').hidden = true; }

  const fileKey = (f) => f.webkitRelativePath || f.name;

  async function handleFiles(fileList) {
    hideError();
    const files = Array.from(fileList);
    const sleepFiles = [];
    let babyFile = null, journalFile = null;
    for (const f of files) {
      // Read only the first 200 bytes to classify; profile files are never read further.
      let head = '';
      try { head = await f.slice(0, 200).text(); } catch (e) { continue; }
      const kind = C.classifyHeader(head.split('\n')[0]);
      if (kind === 'profile' || kind === null) continue;
      if (kind === 'sleep') sleepFiles.push(f);
      else if (kind === 'baby' && !babyFile) babyFile = f;
      else if (kind === 'journal' && !journalFile) journalFile = f;
    }
    if (!sleepFiles.length) {
      showError('No Snoo sleep file found. Choose the personal-data folder, or the CSV in its sleep_data folder.');
      return;
    }
    let note = '';
    if (sleepFiles.length > 1) {
      sleepFiles.sort((a, b) => (fileKey(a) < fileKey(b) ? -1 : fileKey(a) > fileKey(b) ? 1 : 0));
      note = 'This export has more than one sleep file; showing the first.';
    }
    const sleepText = await sleepFiles[0].text();
    const babyText = babyFile ? await babyFile.text() : '';
    const journalText = journalFile ? await journalFile.text() : '';
    if (!babyFile) {
      pending = { sleepText, journalText };
      $('birth-prompt').hidden = false;
      return;
    }
    load({ sleepText, babyText, journalText }, note);
  }

  function load(args, note) {
    let model;
    try {
      model = C.buildModel(args);
    } catch (error) {
      showError(error && error.message ? error.message : 'Sorry, that data could not be read.');
      return;
    }
    $('birth-prompt').hidden = true;
    if (note) { $('load-note').textContent = note; $('load-note').hidden = false; }
    state.model = model;
    $('load-controls').hidden = true;
    const first = model.nights[0].date, last = model.nights[model.nights.length - 1].date;
    $('loaded-line').innerHTML =
      `Loaded ${model.nights.length} nights (${escapeHTML(personDate(first))} – ${escapeHTML(personDate(last, true))}). ` +
      `<a href="#" id="load-another">Load another</a>`;
    $('loaded-line').hidden = false;
    $('load-another').addEventListener('click', (e) => { e.preventDefault(); location.reload(); });
    renderAll();
  }

  // --- Rendering -------------------------------------------------------------
  function renderAll() {
    $('about').hidden = false;
    $('summary-card').hidden = false;
    $('chart-card').hidden = false;
    $('trends-card').hidden = false;
    $('soothing-card').hidden = false;
    $('settings-card').hidden = false;
    if (state.model.journal.length) $('growth-card').hidden = false;
    renderSummary();
    renderSleepChart();
    renderTrends();
    renderSoothing();
    renderSettings();
    renderGrowth();
  }

  // --- Summary (7.4) -----------------------------------------------------------
  function kpi(label, value, sub) {
    return `<div class="kpi"><div class="kpi-label">${escapeHTML(label)}</div>` +
      `<div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  }

  function renderSummary() {
    const m = state.model;
    const first = m.nightDates[0], last = m.nightDates[m.nightDates.length - 1];
    const cards = [];

    cards.push(kpi('Nights recorded',
      `${m.nights.length} of ${m.nightDates.length}`,
      `${escapeHTML(personDate(first))} – ${escapeHTML(personDate(last, true))}`));

    cards.push(kpi('Longest sleep', escapeHTML(hm(m.longest.dur)),
      `week ${m.longest.week} · ${escapeHTML(personDate(m.longest.nightOf))}`));

    for (const h of [6, 10]) {
      const s = m.firstAtLeast[h];
      cards.push(kpi(`First ${h}-hour stretch`,
        s ? `week ${s.week}` : '—',
        s ? `${escapeHTML(hm(s.dur))} on ${escapeHTML(personDate(s.nightOf))}` : 'not reached'));
    }

    // Typical night lately: nights within 27 days of the last night.
    const lastDay = dayNumber(last);
    const recent = m.nights.filter((n) => dayNumber(n.date) >= lastDay - 27);
    const beds = recent.map((n) => n.bed).filter((b) => b !== null);
    cards.push(kpi('Typical night lately',
      recent.length ? escapeHTML(hm(C.medianLow(recent.map((n) => n.total)))) : '—',
      recent.length
        ? `bed ~${clockFromNoon(C.medianLow(beds))} · up ~${clockFromNoon(C.medianLow(recent.map((n) => n.wake)))}`
        : ''));

    const cries = m.sleeps.reduce((n, s) => n + s.cries, 0);
    const timeouts = m.sleeps.filter((s) => s.timedOut).length;
    cards.push(kpi('Cries', nfmt(cries),
      `${timeouts} sleeps ended with the Snoo timing out`));

    $('summary').innerHTML = cards.join('');
  }

  // --- Sleep chart (7.5) --------------------------------------------------------
  function renderSleepChart() {
    const m = state.model;
    const W = 1000, LEFT = 110, RIGHT = 10, TOP = 28, BOTTOM = 24;
    const PLOT_W = W - LEFT - RIGHT;
    const ROW = 4, PITCH = 5;

    let minDate = m.sleeps[0].nightOf, maxDate = m.sleeps[0].nightOf;
    for (const s of m.sleeps) {
      if (s.nightOf < minDate) minDate = s.nightOf;
      if (s.nightOf > maxDate) maxDate = s.nightOf;
    }
    const rows = [];
    for (let n = dayNumber(minDate); n <= dayNumber(maxDate); n++) rows.push(dateFromDayNumber(n));
    const rowIndex = new Map(rows.map((d, i) => [d, i]));
    const H = TOP + rows.length * PITCH + BOTTOM;
    const x = (mn) => LEFT + (mn / 1440) * PLOT_W;
    const rowY = (i) => TOP + i * PITCH;

    const lpCache = new Map();
    const lp = (ms) => {
      let v = lpCache.get(ms);
      if (!v) { v = C.localParts(ms, m.timeZone); lpCache.set(ms, v); }
      return v;
    };
    // DST-safe position of an instant within its row (minutes after the row's noon).
    function posInRow(ms, nightOf) {
      const p = lp(ms);
      const mn = (dayNumber(p.date) - dayNumber(nightOf)) * 1440 + p.hour * 60 + p.minute - 720
        + (ms % 60000) / 60000; // seconds as a fraction of a minute
      return Math.max(0, Math.min(1440, mn)); // clip to the row
    }

    const dataNights = new Set(m.sleeps.map((s) => s.nightOf));
    const birthDay = dayNumber(m.birthDate);

    const s = [`<svg id="sleep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sleep chart, one row per night">`];

    // 1. Week bands
    rows.forEach((date, i) => {
      const ageDays = dayNumber(date) - birthDay;
      const fill = Math.floor(ageDays / 7) % 2 === 0 ? '#ffffff' : '#f8fafc';
      s.push(`<rect x="${LEFT}" y="${rowY(i) - 0.5}" width="${PLOT_W}" height="${PITCH}" fill="${fill}"/>`);
    });

    // 2. No-data rows
    rows.forEach((date, i) => {
      if (!dataNights.has(date)) {
        s.push(`<rect x="${LEFT}" y="${rowY(i)}" width="${PLOT_W}" height="${ROW}" fill="${NODATA_COLOR}"/>`);
      }
    });

    // 3. Grid
    for (let mn = 0; mn <= 1440; mn += 120) {
      const stroke = mn === 720 ? '#94a3b8' : '#e2e8f0';
      const xx = x(mn).toFixed(1);
      s.push(`<line x1="${xx}" y1="${TOP}" x2="${xx}" y2="${H - BOTTOM}" stroke="${stroke}"/>`);
      const label = clockFromNoon(mn % 1440);
      s.push(`<text class="tick" x="${xx}" y="18" text-anchor="middle">${label}</text>`);
      s.push(`<text class="tick" x="${xx}" y="${H - 8}" text-anchor="middle">${label}</text>`);
    }

    // 4. Week lines and labels
    rows.forEach((date, i) => {
      const ageDays = dayNumber(date) - birthDay;
      if (ageDays % 7 !== 0) return;
      const wk = Math.floor(ageDays / 7);
      s.push(`<line x1="${LEFT}" y1="${rowY(i) - 0.5}" x2="${LEFT + PLOT_W}" y2="${rowY(i) - 0.5}" stroke="#cbd5e1"/>`);
      const label = wk % 4 === 0 ? `wk ${wk} · ${personDate(date)}` : `wk ${wk}`;
      s.push(`<text class="tick" x="${LEFT - 8}" y="${rowY(i) + 8}" text-anchor="end">${escapeHTML(label)}</text>`);
    });

    // 5. Sleeps
    for (const sleep of m.sleeps) {
      const i = rowIndex.get(sleep.nightOf);
      const y = rowY(i);
      for (const part of sleep.parts) {
        const x1 = x(posInRow(part.start, sleep.nightOf));
        const x2 = x(posInRow(part.end, sleep.nightOf));
        s.push(`<rect x="${x1.toFixed(2)}" y="${y}" width="${Math.max(0.6, x2 - x1).toFixed(2)}" height="${ROW}" fill="${LEVEL_COLORS.BASELINE}"/>`);
        for (const seg of part.segments) {
          const sx1 = x(posInRow(seg.start, sleep.nightOf));
          const sx2 = x(posInRow(seg.end, sleep.nightOf));
          s.push(`<rect x="${sx1.toFixed(2)}" y="${y}" width="${Math.max(0.6, sx2 - sx1).toFixed(2)}" height="${ROW}" fill="${levelColor(seg.level)}"/>`);
        }
        if (part.reason === 'timeout') {
          const tx = x(posInRow(part.end, sleep.nightOf));
          s.push(`<rect x="${(tx - 1).toFixed(2)}" y="${y - 1}" width="2" height="${ROW + 2}" fill="${TIMEOUT_COLOR}"/>`);
        }
      }
    }

    // 6. Hit targets: rows first, then sleeps (sleeps must win the click/hover).
    rows.forEach((date, i) => {
      if (!dataNights.has(date)) return;
      s.push(`<rect x="${LEFT}" y="${rowY(i) - 0.5}" width="${PLOT_W}" height="${PITCH}" fill="transparent" style="cursor:pointer" data-night="${date}"/>`);
    });
    for (const sleep of m.sleeps) {
      const i = rowIndex.get(sleep.nightOf);
      const x1 = x(posInRow(sleep.parts[0].start, sleep.nightOf));
      const x2 = x(posInRow(sleep.parts[sleep.parts.length - 1].end, sleep.nightOf));
      const title =
        `Night of ${weekdayDate(sleep.nightOf, false)}` +
        ` · week ${sleep.week} day ${sleep.ageDays % 7}${sleep.kind === 'day' ? ' · daytime' : ''}\n` +
        `${fmtClock(sleep.start)} → ${fmtClock(sleep.end)} · ${hm(sleep.dur)}\n` +
        `Cried ${sleep.cries}× · highest level ${sleep.maxLevel || '–'} · ` +
        `${sleep.timedOut ? 'timed out' : 'no timeout'} · ${sleep.parts.length} session${sleep.parts.length === 1 ? '' : 's'}`;
      s.push(`<rect x="${x1.toFixed(2)}" y="${rowY(i) - 0.5}" width="${Math.max(1, x2 - x1).toFixed(2)}" height="${PITCH}" ` +
        `fill="transparent" style="cursor:pointer" data-night="${sleep.nightOf}"><title>${escapeHTML(title)}</title></rect>`);
    }

    // 7. Settings markers
    for (const c of m.settingsChanges) {
      if (c.day < 0 || !rowIndex.has(c.date)) continue;
      const i = rowIndex.get(c.date);
      const ty = rowY(i);
      s.push(`<path d="M ${LEFT - 9} ${ty - 1.5} L ${LEFT - 9} ${ty + ROW + 1.5} L ${LEFT - 4} ${ty + ROW / 2} Z" fill="${TIMEOUT_COLOR}">` +
        `<title>${escapeHTML(settingsChangeText(c))}</title></path>`);
    }

    // Row highlight (drawn last; hidden until a night is clicked).
    s.push(`<rect id="row-highlight" x="${LEFT}" y="0" width="${PLOT_W}" height="${PITCH}" fill="none" stroke="${TIMEOUT_COLOR}" stroke-width="1" vector-effect="non-scaling-stroke" hidden/>`);
    s.push('</svg>');

    $('chart').innerHTML = s.join('');

    // Legend (table order, OTHER skipped).
    const legendItems = LEVEL_ORDER.map((lvl) => [LEVEL_NAMES[lvl], LEVEL_COLORS[lvl]])
      .concat([['Timed out (Snoo stopped)', TIMEOUT_COLOR], ['No data', NODATA_COLOR]]);
    $('chart-legend').innerHTML = legendItems
      .map(([label, color]) => `<span class="item"><span class="sw" style="background:${color}"></span>${escapeHTML(label)}</span>`)
      .join('');

    // Interaction: one click listener; highlight + night detail.
    const svg = $('sleep-svg');
    svg.addEventListener('click', (event) => {
      const hit = event.target.closest('[data-night]');
      if (!hit) return;
      selectNight(hit.getAttribute('data-night'));
    });
    state.chart = { rows, rowIndex, rowY, PITCH };
  }

  function selectNight(date) {
    state.selectedNight = date;
    const hl = $('row-highlight');
    const i = state.chart.rowIndex.get(date);
    if (hl && i !== undefined) {
      hl.setAttribute('y', state.chart.rowY(i) - 0.5);
      hl.removeAttribute('hidden');
    }
    renderNightDetail(date);
    $('night-card').hidden = false;
    $('night-card').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function closeNightDetail() {
    state.selectedNight = null;
    $('night-card').hidden = true;
    const hl = $('row-highlight');
    if (hl) hl.setAttribute('hidden', '');
  }

  // --- Night detail (7.6) ---------------------------------------------------------
  function renderNightDetail(date) {
    const m = state.model;
    const ageDays = dayNumber(date) - dayNumber(m.birthDate);
    $('night-title').textContent =
      `Night of ${weekdayDate(date, true)} · week ${Math.floor(ageDays / 7)} day ${ageDays % 7}`;

    const sleeps = m.sleeps.filter((s) => s.nightOf === date); // already in start order
    if (!sleeps.length) {
      $('night-body').innerHTML = '<p class="grey">No Snoo data for this night.</p>';
      return;
    }

    const head = '<tr><th>Start</th><th>End</th><th>Length</th><th>Sessions</th><th>Cries</th>' +
      '<th>Highest level</th><th>Timed out</th><th>Kind</th></tr>';
    const body = sleeps.map((s) => `<tr>
      <td>${fmtClock(s.start)}</td><td>${fmtClock(s.end)}</td><td>${hm(s.dur)}</td>
      <td>${s.parts.length}</td><td>${s.cries}</td><td>${s.maxLevel || '–'}</td>
      <td>${s.timedOut ? 'Yes' : ''}</td><td>${s.kind === 'day' ? 'Day' : 'Night'}</td>
    </tr>`).join('');

    let footer = '';
    const nightSleeps = sleeps.filter((s) => s.kind === 'night');
    if (nightSleeps.length) {
      footer = `<tr class="total-row"><td>Night total</td><td></td><td>${hm(nightSleeps.reduce((n, s) => n + s.dur, 0))}</td>` +
        `<td></td><td>${nightSleeps.reduce((n, s) => n + s.cries, 0)}</td><td></td>` +
        `<td>${nightSleeps.filter((s) => s.timedOut).length}</td><td></td></tr>`;
    }

    // Time at each level for the whole row (all sleeps, from the parts' levelMs).
    const levelMs = {};
    for (const s of sleeps) {
      for (const part of s.parts) {
        for (const k in part.levelMs) levelMs[k] = (levelMs[k] || 0) + part.levelMs[k];
      }
    }
    const merged = {};
    for (const k in levelMs) {
      const key = LEVEL_ORDER.includes(k) ? k : 'OTHER';
      merged[key] = (merged[key] || 0) + levelMs[k];
    }
    const items = [...LEVEL_ORDER, 'OTHER']
      .filter((k) => Math.floor((merged[k] || 0) / MIN) >= 1)
      .map((k) => `<span class="item"><span class="sw" style="background:${levelColor(k)}"></span>${escapeHTML(LEVEL_NAMES[k])} ${hm(merged[k])}</span>`)
      .join(' · ');

    $('night-body').innerHTML =
      `<table>${head}${body}${footer}</table>` +
      `<p style="margin-top:12px"><span class="grey">Time at each level&ensp;</span>` +
      `<span class="legend" style="display:inline-flex">${items || '<span class="grey">none</span>'}</span></p>`;
  }

  // --- Weekly trends (7.7) -----------------------------------------------------------
  function lineChart({ title, series, yDomain, yTicks, yFormat, invertY, settingsChanges }) {
    const m = state.model;
    const weeks = m.weeks;
    const VW = 480, VH = 220, L = 44, R = 12, T = 26, B = 30;
    const plotW = VW - L - R, plotH = VH - T - B;
    const x0 = weeks[0].week, x1 = weeks[weeks.length - 1].week;
    const xf = (wk) => L + (x1 === x0 ? 0 : (wk - x0) / (x1 - x0)) * plotW;
    const d0 = yDomain[0], d1 = yDomain[1];
    const yf = (v) => invertY
      ? T + ((v - d0) / (d1 - d0)) * plotH
      : T + (1 - (v - d0) / (d1 - d0)) * plotH;

    const s = [`<svg viewBox="0 0 ${VW} ${VH}" role="img" aria-label="${escapeHTML(title)}">`];
    s.push(`<text class="chart-title" x="${L}" y="14">${escapeHTML(title)}</text>`);

    // x ticks: wk N every 4 weeks, light vertical grid.
    for (let w = Math.ceil(x0 / 4) * 4; w <= x1; w += 4) {
      const xx = xf(w).toFixed(1);
      s.push(`<line x1="${xx}" y1="${T}" x2="${xx}" y2="${T + plotH}" stroke="#e2e8f0"/>`);
      s.push(`<text x="${xx}" y="${VH - 10}" text-anchor="middle">wk ${w}</text>`);
    }
    // y grid and labels.
    for (const v of yTicks) {
      const yy = yf(v).toFixed(1);
      s.push(`<line x1="${L}" y1="${yy}" x2="${L + plotW}" y2="${yy}" stroke="#e2e8f0"/>`);
      s.push(`<text x="${L - 6}" y="${Number(yy) + 3}" text-anchor="end">${escapeHTML(String(yFormat(v)))}</text>`);
    }
    // Settings markers.
    for (const c of settingsChanges) {
      if (c.day < 0) continue;
      const xx = xf(c.day / 7);
      if (xx < L || xx > L + plotW) continue;
      s.push(`<line x1="${xx.toFixed(1)}" y1="${T}" x2="${xx.toFixed(1)}" y2="${T + plotH}" stroke="#94a3b8" stroke-dasharray="3 3">` +
        `<title>${escapeHTML(settingsChangeText(c))}</title></line>`);
    }
    // Series: polylines that break at missing weeks, plus point circles with titles.
    for (const sr of series) {
      let run = [];
      const circles = [];
      const flush = () => {
        if (run.length > 1) s.push(`<polyline points="${run.join(' ')}" fill="none" stroke="${sr.color}" stroke-width="2"/>`);
        run = [];
      };
      weeks.forEach((w, i) => {
        const v = sr.values[i];
        if (v === null || v === undefined) { flush(); return; }
        const px = xf(w.week), py = yf(v);
        run.push(`${px.toFixed(1)},${py.toFixed(1)}`);
        circles.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3" fill="${sr.color}">` +
          `<title>${escapeHTML(`Week ${w.week} (${w.nights} night${w.nights === 1 ? '' : 's'}): ${sr.fmt(v)}`)}</title></circle>`);
      });
      flush();
      s.push(circles.join(''));
    }
    // Legend at top right when there is more than one series.
    if (series.length > 1) {
      let xCur = VW - R;
      for (let i = series.length - 1; i >= 0; i--) {
        const label = series[i].name;
        xCur -= label.length * 5.6;
        s.push(`<text x="${xCur.toFixed(1)}" y="14">${escapeHTML(label)}</text>`);
        xCur -= 11;
        s.push(`<rect x="${xCur.toFixed(1)}" y="6" width="8" height="8" rx="1" fill="${series[i].color}"/>`);
        xCur -= 16;
      }
    }
    s.push('</svg>');
    return s.join('');
  }

  function renderTrends() {
    const m = state.model;
    const w = m.weeks;
    const maxCount = w.reduce((n, x) => Math.max(n, x.count), 0);
    const tickCount = Math.max(4, maxCount);
    const allBedWake = w.flatMap((x) => [x.bed, x.wake]).filter((v) => v !== null);
    const bedLo = Math.floor(Math.min(...allBedWake) / 60) * 60;
    const bedHi = Math.ceil(Math.max(...allBedWake) / 60) * 60;
    const bedTicks = [];
    for (let v = bedLo; v <= bedHi; v += 120) bedTicks.push(v);
    const countTicks = [];
    for (let v = 0; v <= tickCount; v++) countTicks.push(v);

    $('trends').innerHTML = [
      `<div>${lineChart({
        title: 'Hours in the Snoo per night', weeks: w,
        series: [{ name: 'Median', color: '#2563eb', values: w.map((x) => x.total / HOUR), fmt: (v) => hm(v * HOUR) }],
        yDomain: [0, 13], yTicks: [0, 2, 4, 6, 8, 10, 12], yFormat: (v) => `${v}h`,
        settingsChanges: m.settingsChanges,
      })}</div>`,
      `<div>${lineChart({
        title: 'Longest stretch', weeks: w,
        series: [{ name: 'Median', color: '#2563eb', values: w.map((x) => x.longest / HOUR), fmt: (v) => hm(v * HOUR) }],
        yDomain: [0, 13], yTicks: [0, 2, 4, 6, 8, 10, 12], yFormat: (v) => `${v}h`,
        settingsChanges: m.settingsChanges,
      })}</div>`,
      `<div>${lineChart({
        title: 'Sleeps per night', weeks: w,
        series: [{ name: 'Median', color: '#2563eb', values: w.map((x) => x.count), fmt: (v) => `${v}` }],
        yDomain: [0, tickCount], yTicks: countTicks, yFormat: (v) => `${v}`,
        settingsChanges: m.settingsChanges,
      })}</div>`,
      `<div>${lineChart({
        title: 'Bedtime and end of night', weeks: w,
        series: [
          { name: 'Bedtime', color: '#6366f1', values: w.map((x) => x.bed), fmt: clockFromNoon },
          { name: 'End of night', color: '#f59e0b', values: w.map((x) => x.wake), fmt: clockFromNoon },
        ],
        yDomain: [bedLo, bedHi], yTicks: bedTicks, yFormat: clockFromNoon, invertY: true,
        settingsChanges: m.settingsChanges,
      })}</div>`,
    ].join('');
  }

  // --- Soothing by week (7.8) ------------------------------------------------------------
  function renderSoothing() {
    const m = state.model;
    const w = m.weeks;
    const VW = 1000, VH = 260, L = 44, R = 12, T = 30, B = 30;
    const plotW = VW - L - R, plotH = VH - T - B;
    const slot = plotW / w.length;
    const barW = slot * 0.7;

    const minsOf = (wk, level) => (wk.fussMs[level] || 0) / MIN / wk.nights;
    const totalOf = (wk) => FUSS_LEVELS.reduce((a, k) => a + minsOf(wk, k), 0);
    const maxTotal = w.reduce((n, x) => Math.max(n, totalOf(x)), 0);
    // Round before ceil so a bar of e.g. 90.13 minutes tops out at 90, not 100.
    const top = Math.max(10, Math.ceil(Math.round(maxTotal) / 10) * 10);
    const step = top / 10 > 8 ? 20 : 10;
    const yOf = (mins) => T + (1 - mins / top) * plotH;

    const s = [`<svg viewBox="0 0 ${VW} ${VH}" role="img" aria-label="Soothing minutes per night by week, stacked bar chart">`];
    for (let v = 0; v <= top; v += step) {
      const yy = yOf(v).toFixed(1);
      s.push(`<line x1="${L}" y1="${yy}" x2="${L + plotW}" y2="${yy}" stroke="#e2e8f0"/>`);
      s.push(`<text x="${L - 6}" y="${Number(yy) + 3}" text-anchor="end">${v}m</text>`);
    }
    w.forEach((wk, i) => {
      const cx = L + i * slot + slot / 2;
      const bx = cx - barW / 2;
      const parts = [];
      let acc = 0;
      for (const level of FUSS_LEVELS) {
        const mins = minsOf(wk, level);
        if (mins >= 0.1) { // below a tenth of a minute the segment would be an invisible sub-pixel sliver
          const y1 = yOf(acc + mins);
          parts.push(`<rect x="${bx.toFixed(1)}" y="${y1.toFixed(1)}" width="${barW.toFixed(1)}" height="${(yOf(acc) - y1).toFixed(1)}" fill="${LEVEL_COLORS[level]}"/>`);
        }
        acc += mins;
      }
      if (wk.timeouts > 0) {
        parts.push(`<text x="${cx.toFixed(1)}" y="${(yOf(acc) - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="#7f1d1d">${wk.timeouts}×</text>`);
      }
      const mins = FUSS_LEVELS.map((k) => minsOf(wk, k));
      const total = Math.round(mins.reduce((a, b) => a + b, 0));
      const title = `Week ${wk.week} (${wk.nights} nights): ${total} min soothing per night ` +
        `(L1 ${Math.round(mins[0])}, L2 ${Math.round(mins[1])}, L3 ${Math.round(mins[2])}, ` +
        `L4 ${Math.round(mins[3])}, pre-timeout ${Math.round(mins[4])}), ${wk.timeouts} timeouts`;
      s.push(`<g><title>${escapeHTML(title)}</title>${parts.join('')}</g>`);
      if ((wk.week - w[0].week) % 2 === 0) {
        s.push(`<text x="${cx.toFixed(1)}" y="${VH - 10}" text-anchor="middle">wk ${wk.week}</text>`);
      }
    });
    s.push('</svg>');
    $('soothing').innerHTML = s.join('');

    $('soothing-legend').innerHTML =
      FUSS_LEVELS.map((k) => `<span class="item"><span class="sw" style="background:${LEVEL_COLORS[k]}"></span>${escapeHTML(LEVEL_NAMES[k])}</span>`).join('') +
      `<span class="item grey">N× = sleeps that ended with the Snoo timing out</span>`;
  }

  // --- Settings history (7.9) --------------------------------------------------------------
  const SETTING_LABELS = {
    responsivenessLevel: 'Responsiveness',
    minimalLevelVolume: 'Baseline volume',
    soothingLevelVolume: 'Soothing volume',
    minimalLevel: 'Minimum level',
    motionLimiter: 'Motion limiter',
    weaning: 'Weaning mode',
    carRideMode: 'Car ride mode',
  };
  function settingLabel(key) { return SETTING_LABELS[key] || key; }
  function settingValue(v) {
    if (v === null || v === undefined) return '—';
    if (v === true) return 'On';
    if (v === false) return 'Off';
    const s = String(v);
    const lvl = /^lvl(-?\d+)$/.exec(s);
    if (lvl) {
      const n = Number(lvl[1]);
      if (n < 0) return `\u2212${-n}`; // real minus sign
      return n > 0 ? `+${n}` : '0';
    }
    if (s === 'baseline') return 'Baseline';
    return s;
  }
  function settingsChangeText(c) {
    if (c.initial) {
      return 'Initial settings: ' + c.changes.map((ch) => `${settingLabel(ch.key)} ${settingValue(ch.to)}`).join(', ');
    }
    return c.changes.map((ch) => `${settingLabel(ch.key)}: ${settingValue(ch.from)} → ${settingValue(ch.to)}`).join('; ');
  }

  function renderSettings() {
    const m = state.model;
    const head = '<tr><th>Date</th><th>Age</th><th>Change</th></tr>';
    const body = m.settingsChanges.map((c) => `<tr>
      <td>${escapeHTML(personDate(c.date, true))}</td>
      <td>${c.day < 0 ? 'before birth' : `week ${Math.floor(c.day / 7)} day ${c.day % 7}`}</td>
      <td>${escapeHTML(settingsChangeText(c))}</td>
    </tr>`).join('');
    $('settings').innerHTML = `<table>${head}${body}</table>`;
  }

  // --- Growth (7.10) ---------------------------------------------------------------------
  function renderGrowth() {
    const m = state.model;
    if (!m.journal.length) return;
    const groups = [];
    const byKey = new Map();
    for (const r of m.journal) {
      let g = byKey.get(r.startTime);
      if (!g) { g = { date: r.date, data: {} }; byKey.set(r.startTime, g); groups.push(g); }
      Object.assign(g.data, r.data);
    }
    const head = '<tr><th>Date</th><th>Age</th><th>Weight</th><th>Height</th></tr>';
    const body = groups.map((g) => {
      const day = dayNumber(g.date) - dayNumber(m.birthDate);
      let weight = '—', height = '—';
      if (g.data.weightMetric !== undefined) {
        const lb = Math.floor(g.data.weightImperial / 16), oz = g.data.weightImperial % 16;
        weight = `${(g.data.weightMetric / 1000).toFixed(2)} kg <span class="grey">(${lb} lb ${oz} oz)</span>`;
      }
      if (g.data.heightMetric !== undefined) {
        height = `${g.data.heightMetric.toFixed(1)} cm <span class="grey">(${g.data.heightImperial} in)</span>`;
      }
      return `<tr><td>${escapeHTML(personDate(g.date, true))}</td><td>day ${day}</td><td>${weight}</td><td>${height}</td></tr>`;
    }).join('');
    $('growth').innerHTML = `<table>${head}${body}</table>`;
  }

  // --- Wiring ---------------------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', () => {
    $('pick-folder').addEventListener('change', (e) => {
      handleFiles(e.target.files).catch((error) => showError(error && error.message ? error.message : 'Sorry, those files could not be read.'));
    });
    $('pick-files').addEventListener('change', (e) => {
      handleFiles(e.target.files).catch((error) => showError(error && error.message ? error.message : 'Sorry, those files could not be read.'));
    });
    $('birth-continue').addEventListener('click', () => {
      hideError();
      const birthDate = $('birth-date').value;
      if (!birthDate) { showError('Enter the birth date to continue.'); return; }
      if (!pending) return;
      load({ sleepText: pending.sleepText, journalText: pending.journalText, birthDate }, '');
    });
    $('night-close').addEventListener('click', closeNightDetail);
  });
})();
