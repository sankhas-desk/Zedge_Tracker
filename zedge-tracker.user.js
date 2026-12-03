// ==UserScript==
// @name         Zedge 28-Day Upload Tracker
// @namespace    https://upload.zedge.net/
// @version      2.8
// @description  100 uploads per 28 days tracker + Zedge earnings since a fixed date + daily $1 flower + holiday upload suggestions (minimal UI)
// @match        https://upload.zedge.net/*
// @license      MIT
// @updateURL    https://raw.githubusercontent.com/sankhas-desk/Zedge_Tracker/main/zedge-tracker.user.js
// @downloadURL  https://raw.githubusercontent.com/sankhas-desk/Zedge_Tracker/main/zedge-tracker.user.js
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// ==/UserScript==

(function () {
  'use strict';

  const LIMIT = 100, WINDOW = 28, TZ = 'Asia/Colombo';   // Sri Lanka time (UTC+5:30)
  const BASE = Math.floor(LIMIT / WINDOW);                // 3 images per day pace
  const KEY = 'zedgeTracker_v1';                          // same key = your saved data is kept

  // earnings settings
  const EARN_START_DEFAULT = '2026-10-18';                // used until you pick a date in the panel
  const EKEY = 'zedgeTracker_earnStart';
  let EARN_START = EARN_START_DEFAULT;
  try {
    const v = typeof GM_getValue === 'function' ? GM_getValue(EKEY, '') : localStorage.getItem(EKEY);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v || '')) EARN_START = v;
  } catch (e) {}
  const API = 'https://api-gateway-v2.zedge.net';
  const EARN_REFRESH_MS = 5 * 60 * 1000;
  const EARN_QUERY = `
    query insightsTotalsAsUser($input: InsightInput!) {
      insightsTotalsAsUser(input: $input) {
        revenue { value }
      }
    }`;

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  /* ---------- day helpers (Sri Lanka calendar days) ---------- */
  const dayOf = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });   // YYYY-MM-DD
  const idx = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  const strOf = i => new Date(i * 864e5).toISOString().slice(0, 10);

  /* ---------- holiday upload windows (from your CSV) ---------- */
  // s = window start, t = window end (inclusive, Sri Lanka calendar days)
  const HOLIDAYS = [
    { n: 'Christmas',                 e: '🎄', s: '2026-11-01', t: '2026-12-22' },
    { n: "New Year's Day",            e: '🎆', s: '2026-12-01', t: '2026-12-31' },
    { n: "Valentine's Day",           e: '💝', s: '2027-01-15', t: '2027-02-12' },
    { n: "St. Patrick's Day",         e: '☘️', s: '2027-02-20', t: '2027-03-15' },
    { n: 'Easter',                    e: '🐣', s: '2027-03-01', t: '2027-03-26' },
    { n: "Mother's Day",              e: '🌷', s: '2027-04-15', t: '2027-05-07' },
    { n: 'Memorial Day',              e: '🎖️', s: '2027-05-05', t: '2027-05-29' },
    { n: 'Juneteenth',                e: '✊', s: '2027-05-25', t: '2027-06-17' },
    { n: "Father's Day",              e: '👔', s: '2027-05-28', t: '2027-06-18' },
    { n: 'Independence Day (4th of July)', e: '🎇', s: '2027-06-05', t: '2027-07-03' },
    { n: 'Labor Day',                 e: '🛠️', s: '2027-08-12', t: '2027-09-04' },
    { n: 'Halloween',                 e: '🎃', s: '2027-09-20', t: '2027-10-29' },
    { n: 'Veterans Day',              e: '🇺🇸', s: '2027-10-20', t: '2027-11-09' },
    { n: 'Thanksgiving',              e: '🦃', s: '2027-11-01', t: '2027-11-23' },
    { n: 'Christmas',                 e: '🎄', s: '2027-11-15', t: '2027-12-22' },
  ];
  const fmtDay = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  function holidayHtml() {
    const today = dayOf(Date.now()), t = idx(today);
    const active = HOLIDAYS.filter(h => today >= h.s && today <= h.t)
      .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));          // ending soonest first
    let rows;
    if (active.length) {
      rows = active.map(h => {
        const left = idx(h.t) - t;
        const soon = left <= 7;
        return `<div class="zt-hol-r"><span class="zt-hol-n">${h.e} ${h.n.replace(/ \(.*\)$/, '')}</span>
                  <span class="zt-hol-d${soon ? ' soon' : ''}">until ${fmtDay(h.t)} · ${left === 0 ? 'last day' : left + 'd left'}</span></div>`;
      }).join('');
    } else {
      const next = HOLIDAYS.filter(h => h.s > today).sort((a, b) => (a.s < b.s ? -1 : 1))[0];
      rows = next
        ? `<div class="zt-hol-r"><span class="zt-hol-n">${next.e} ${next.n.replace(/ \(.*\)$/, '')}</span>
             <span class="zt-hol-d">starts ${fmtDay(next.s)} · in ${idx(next.s) - t}d</span></div>`
        : `<div class="zt-mut">No holiday windows left in the list.</div>`;
    }
    return `<div class="zt-hol-t">${active.length ? 'Better to upload' : 'Better to upload · next'}</div>${rows}`;
  }

  /* ---------- daily $1 flower ---------- */
  const BLOOM_AT = 1;                          // dollars earned today that trigger the flower
  const BKEY = 'zedgeTracker_bloomDay';        // stores the last day the flower bloomed (once per day)

  function bloom() {
    if (!document.getElementById('zt-bloom-css')) {
      const s = document.createElement('style');
      s.id = 'zt-bloom-css';
      s.textContent = `
        #zt-bloom{position:fixed;width:110px;height:110px;z-index:2147483647;pointer-events:none;
          animation:ztBloom 1s ease-out forwards;filter:drop-shadow(0 4px 10px rgba(0,0,0,.3))}
        @keyframes ztBloom{
          0%{transform:scale(0) rotate(-90deg);opacity:0}
          55%{transform:scale(1) rotate(0);opacity:1}
          80%{transform:scale(1.05) rotate(0);opacity:1}
          100%{transform:scale(1.1) rotate(0);opacity:0}}`;
      document.head.appendChild(s);
    }
    const old = document.getElementById('zt-bloom'); if (old) old.remove();

    const panel = document.getElementById('zt');
    const r = panel ? panel.getBoundingClientRect() : { left: innerWidth - 280, width: 264, top: innerHeight - 100 };
    const petals = [0, 45, 90, 135, 180, 225, 270, 315].map(a =>
      `<ellipse cx="50" cy="27" rx="9" ry="20" fill="#f9a8d4" stroke="#ec4899" stroke-width="1" transform="rotate(${a} 50 50)"/>`
    ).join('');

    const el = document.createElement('div');
    el.id = 'zt-bloom';
    el.style.left = (r.left + r.width / 2 - 55) + 'px';
    el.style.top = Math.max(8, r.top - 115) + 'px';
    el.innerHTML = `<svg viewBox="0 0 100 100" width="110" height="110">${petals}
      <circle cx="50" cy="50" r="11" fill="#fcd34d" stroke="#f59e0b" stroke-width="1.5"/></svg>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  async function checkBloom(id) {
    const today = dayOf(Date.now());
    let last = '';
    try { last = typeof GM_getValue === 'function' ? GM_getValue(BKEY, '') : localStorage.getItem(BKEY); } catch (e) {}
    if (last === today) return;                       // already bloomed today

    const opts = {
      method: 'POST',
      headers: Object.assign({}, template.headers, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        query: EARN_QUERY,
        variables: { input: { businessId: id, start: today, end: today } },
      }),
    };
    if (template.credentials) opts.credentials = template.credentials;
    if (template.mode) opts.mode = template.mode;

    const res = await _fetch.call(W, API, opts);
    const json = await res.json();
    const v = json && json.data && json.data.insightsTotalsAsUser && json.data.insightsTotalsAsUser.revenue.value;
    if (typeof v === 'number' && v >= BLOOM_AT) {
      try { typeof GM_setValue === 'function' ? GM_setValue(BKEY, today) : localStorage.setItem(BKEY, today); } catch (e) {}
      bloom();
    }
  }

  /* =====================================================================
     EARNINGS: copy the dashboard's own request settings (memory only).
     ===================================================================== */
  let template = null, earnTimer, earnBusy = false;

  // keep the last captured request settings so earnings still work right after a page refresh
  // (stored privately in Tampermonkey storage; cleared automatically if the session expires)
  const RKEY = 'zedgeTracker_req';
  let lastSaved = '';
  function loadReq() {
    try {
      const raw = typeof GM_getValue === 'function' ? GM_getValue(RKEY, '') : localStorage.getItem(RKEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      return o && o.headers && typeof o.headers === 'object' ? o : null;
    } catch (e) { return null; }
  }
  function saveReq(o) {
    const str = o ? JSON.stringify(o) : '';
    if (str === lastSaved) return;
    lastSaved = str;
    try { typeof GM_setValue === 'function' ? GM_setValue(RKEY, str) : localStorage.setItem(RKEY, str); } catch (e) {}
  }
  template = loadReq();
  lastSaved = template ? JSON.stringify(template) : '';
  const _fetch = W.fetch;

  W.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url);
      if (url && url.startsWith(API)) {
        const src = (init && init.headers) || (input && typeof input !== 'string' && input.headers) || {};
        const h = new Headers(src);
        const headers = {};
        h.forEach((v, k) => { if (k !== 'content-length') headers[k] = v; });
        if (Object.keys(headers).length) {
          template = { headers };
          const cred = (init && init.credentials) || (input && input.credentials);
          const mode = (init && init.mode) || (input && input.mode);
          if (cred) template.credentials = cred;
          if (mode) template.mode = mode;
          saveReq(template);
          scheduleEarn(500);
        }
      }
    } catch (e) {}
    return _fetch.apply(this, arguments);
  };

  function businessId() {
    const m = location.pathname.match(/\/business\/([0-9a-f-]{36})/i);
    return m ? m[1] : null;
  }
  function scheduleEarn(ms) { clearTimeout(earnTimer); earnTimer = setTimeout(updateEarn, ms); }

  let earnEl = null;
  function showEarn(main, sub) {
    if (!earnEl) return;
    earnEl.innerHTML = `
      <span class="zt-earn-val">${main}</span>
      <span class="zt-mut zt-earn-sub">${sub}</span>`;
  }

  async function updateEarn() {
    const id = businessId();
    if (!id) { showEarn('—', 'open your business dashboard'); return; }
    if (!template) { showEarn('…', 'waiting for the page to load (click to retry)'); return; }
    if (earnBusy) return;
    earnBusy = true;
    try {
      const end = dayOf(Date.now());
      const opts = {
        method: 'POST',
        headers: Object.assign({}, template.headers, { 'content-type': 'application/json' }),
        body: JSON.stringify({
          query: EARN_QUERY,
          variables: { input: { businessId: id, start: EARN_START, end } },
        }),
      };
      if (template.credentials) opts.credentials = template.credentials;
      if (template.mode) opts.mode = template.mode;

      const res = await _fetch.call(W, API, opts);
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) {}
      const errMsg = json && json.errors && json.errors.length ? String(json.errors[0].message || '') : '';
      if (res.status === 401 || res.status === 403 || /unauth|token|expired|forbidden|jwt|not authori/i.test(errMsg)) {
        // saved session is out of date: drop it and wait for the page's own fresh request
        template = null; saveReq(null);
        showEarn('…', 'session expired, open any dashboard page');
        return;
      }
      if (!json) throw new Error('HTTP ' + res.status + ': ' + text.slice(0, 120));
      if (errMsg) throw new Error(errMsg);
      const v = json.data && json.data.insightsTotalsAsUser && json.data.insightsTotalsAsUser.revenue.value;
      if (typeof v !== 'number') throw new Error('Unexpected reply: ' + text.slice(0, 120));
      showEarn('$' + v.toFixed(2), `since ${EARN_START}`);
      checkBloom(id).catch(() => {});      // bloom a flower once per day when today's earnings reach $1
    } catch (e) {
      showEarn('error', String(e.message || e).slice(0, 140));
      console.error('[Zedge earnings]', e);
    } finally {
      earnBusy = false;
    }
  }

  /* =====================================================================
     UPLOAD TRACKER (logic unchanged)
     ===================================================================== */
  const store = {
    get() {
      try {
        const raw = typeof GM_getValue === 'function' ? GM_getValue(KEY, '{}') : (localStorage.getItem(KEY) || '{}');
        const o = JSON.parse(raw);
        return o && typeof o === 'object' ? o : {};
      } catch (e) { return {}; }
    },
    set(v) {
      const s = JSON.stringify(v);
      try { typeof GM_setValue === 'function' ? GM_setValue(KEY, s) : localStorage.setItem(KEY, s); } catch (e) {}
    }
  };
  let entries = store.get();

  function compute() {
    const days = Object.keys(entries).sort();
    if (!days.length) return { started: false };
    const todayS = dayOf(Date.now()), t = idx(todayS);
    const get = i => entries[strOf(i)] || 0;
    const s = idx(days[0]);
    const n = t - s + 1;                       // day number of the period
    const todayCount = get(t);

    if (n <= WINDOW) {
      const used = days.reduce((a, d) => a + entries[d], 0);
      const left = Math.max(0, LIMIT - used);
      const usedBefore = used - todayCount;
      const allowance = n === WINDOW
        ? Math.max(0, LIMIT - usedBefore)
        : Math.max(0, Math.min(LIMIT - usedBefore, BASE * n - usedBefore));
      return { started: true, mode: 'period', n, daysLeft: WINDOW - n, used, left, allowance, todayCount,
               canToday: Math.max(0, Math.min(left, allowance - todayCount)),
               rollingFrom: strOf(s + WINDOW) };
    }

    let used = 0;
    for (let i = t - WINDOW + 1; i <= t; i++) used += get(i);
    const left = Math.max(0, LIMIT - used);
    return { started: true, mode: 'rolling', n, used, left, todayCount,
             canToday: left, allowance: Math.min(LIMIT, left + todayCount),
             freedTomorrow: get(t - WINDOW + 1) };
  }

  /* ---------- UI ---------- */
  function init() {
    const css = document.createElement('style');
    css.textContent = `
      #zt{--bg:rgba(20,22,28,.92);--fg:#f2f3f5;--mut:#8b919e;--line:rgba(255,255,255,.08);--field:rgba(255,255,255,.06);
          --ok:#5eead4;--bad:#fb7185;--gold:#fcd34d;--btn-fg:#14161c;--scheme:dark;--shadow:rgba(0,0,0,.35);
          position:fixed;right:16px;bottom:16px;z-index:2147483647;width:264px;background:var(--bg);color:var(--fg);
          font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;border:1px solid var(--line);border-radius:16px;
          box-shadow:0 8px 30px var(--shadow);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);overflow:hidden}
      #zt[data-theme="light"]{--bg:rgba(255,255,255,.95);--fg:#14161c;--mut:#6b7280;--line:rgba(0,0,0,.09);--field:rgba(0,0,0,.05);
          --ok:#0d9488;--bad:#e11d48;--gold:#b45309;--btn-fg:#ffffff;--scheme:light;--shadow:rgba(0,0,0,.15)}
      #zt *{box-sizing:border-box;margin:0}
      #zt .zt-hd{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;cursor:pointer;user-select:none}
      #zt .zt-title{font-weight:600;letter-spacing:.01em}
      #zt .zt-theme{background:none;color:var(--mut);padding:0 8px;font-size:14px;line-height:1;font-weight:400}
      #zt .zt-tog{color:var(--mut);font-size:16px;line-height:1}
      #zt .zt-bd{padding:2px 14px 14px}
      #zt .zt-mut{color:var(--mut);font-size:11.5px}
      #zt .zt-hol{padding:2px 0 10px;margin-bottom:10px;border-bottom:1px solid var(--line)}
      #zt .zt-hol-t{font-size:10.5px;color:var(--mut);text-transform:uppercase;letter-spacing:.07em;margin-bottom:4px}
      #zt .zt-hol-r{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 0}
      #zt .zt-hol-n{font-weight:600}
      #zt .zt-hol-d{color:var(--mut);font-size:11.5px;text-align:right}
      #zt .zt-hol-d.soon{color:var(--gold)}
      #zt .zt-earn{display:flex;align-items:baseline;justify-content:space-between;gap:8px;cursor:pointer;padding-bottom:10px}
      #zt .zt-earn-val{font-size:18px;font-weight:600;color:var(--gold)}
      #zt .zt-earn-sub{text-align:right}
      #zt .zt-hero{display:flex;align-items:baseline;gap:8px;padding-top:10px;border-top:1px solid var(--line)}
      #zt .zt-big{font-size:44px;font-weight:700;line-height:1;color:var(--ok);letter-spacing:-.02em}
      #zt .zt-big.zero{color:var(--bad)}
      #zt .zt-bar{height:4px;border-radius:4px;background:var(--field);margin:12px 0 8px;overflow:hidden}
      #zt .zt-bar>i{display:block;height:100%;background:var(--ok);border-radius:4px;transition:width .3s}
      #zt .zt-stats{display:flex;justify-content:space-between}
      #zt .zt-stats b{font-weight:600}
      #zt .zt-form{display:flex;gap:6px;margin-top:12px}
      #zt input{background:var(--field);color:var(--fg);border:1px solid transparent;border-radius:8px;padding:6px 8px;font:inherit;min-width:0;color-scheme:var(--scheme)}
      #zt input:focus{outline:none;border-color:var(--mut)}
      #zt #zt-n{width:56px}
      #zt #zt-d{flex:1}
      #zt button{background:var(--fg);color:var(--btn-fg);border:0;border-radius:8px;padding:6px 12px;font:inherit;font-weight:600;cursor:pointer}
      #zt button:hover{opacity:.85}
      #zt details{margin-top:10px}
      #zt summary{cursor:pointer;color:var(--mut);font-size:11.5px;list-style:none}
      #zt summary::-webkit-details-marker{display:none}
      #zt .zt-set{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px}
      #zt .zt-set input{flex:1;max-width:140px}
      #zt .zt-hist{max-height:110px;overflow:auto;margin-top:6px}
      #zt .zt-hist .r{display:flex;justify-content:space-between;align-items:center;padding:2px 0;font-size:12px}
      #zt .zt-hist button{background:none;color:var(--mut);padding:0 4px;font-weight:400}
      #zt .zt-hist button:hover{color:var(--bad);opacity:1}
      #zt .zt-reset{background:none!important;color:var(--mut)!important;padding:6px 0!important;font-weight:400!important;font-size:11.5px;margin-top:6px}
      #zt .zt-reset:hover{color:var(--bad)!important}
      #zt .zt-foot{display:flex;align-items:center;justify-content:space-between;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
      #zt .zt-wa{display:inline-flex;align-items:center;color:#25D366;opacity:.9;transition:opacity .15s,transform .15s}
      #zt .zt-wa:hover{opacity:1;transform:scale(1.12)}
      #zt .zt-wa svg{width:18px;height:18px;display:block;fill:currentColor}
    `;
    document.head.appendChild(css);

    const box = document.createElement('div');
    box.id = 'zt';
    box.innerHTML = `
      <div class="zt-hd"><span class="zt-title">Zedge Tracker</span><span style="display:flex;align-items:center"><button class="zt-theme" id="zt-theme" title="Switch light / dark"></button><span class="zt-tog" id="zt-tog">–</span></span></div>
      <div class="zt-bd" id="zt-bd">
        <div class="zt-hol" id="zt-hol"></div>
        <div class="zt-earn" id="zt-earn" title="Click to refresh earnings"></div>
        <div id="zt-info"></div>
        <div class="zt-form">
          <input id="zt-n" type="number" min="0" max="${LIMIT}" value="0" title="Images uploaded">
          <input id="zt-d" type="date" title="Day of the uploads">
          <button id="zt-go">Add</button>
        </div>
        <details>
          <summary>History &amp; settings</summary>
          <div class="zt-set"><span class="zt-mut">Earnings start date</span><input id="zt-es" type="date" title="Earnings are counted from this date"></div>
          <div class="zt-hist" id="zt-hist"></div>
          <button class="zt-reset" id="zt-reset">Reset everything</button>
        </details>
        <div class="zt-foot">
          <span class="zt-mut">© 2026 Sankha De Silva</span>
          <a class="zt-wa" href="https://wa.me/94714685034" target="_blank" rel="noopener noreferrer" title="Chat on WhatsApp" aria-label="Chat on WhatsApp">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
          </a>
        </div>
      </div>`;
    document.body.appendChild(box);

    const $ = id => box.querySelector('#' + id);
    const info = $('zt-info'), hist = $('zt-hist'), nIn = $('zt-n'), dIn = $('zt-d');
    earnEl = $('zt-earn');
    earnEl.addEventListener('click', () => updateEarn());

    // theme: saved choice, else follow the system
    const TKEY = 'zedgeTracker_theme';
    let theme = 'dark';
    try {
      const t = typeof GM_getValue === 'function' ? GM_getValue(TKEY, '') : localStorage.getItem(TKEY);
      theme = (t === 'light' || t === 'dark') ? t
        : (W.matchMedia && W.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    } catch (e) {}
    const themeBtn = $('zt-theme');
    function applyTheme() {
      box.setAttribute('data-theme', theme);
      themeBtn.textContent = theme === 'light' ? '🌙' : '☀️';
    }
    applyTheme();
    themeBtn.addEventListener('click', e => {
      e.stopPropagation();   // don't collapse the panel
      theme = theme === 'light' ? 'dark' : 'light';
      try { typeof GM_setValue === 'function' ? GM_setValue(TKEY, theme) : localStorage.setItem(TKEY, theme); } catch (e2) {}
      applyTheme();
    });

    const esIn = $('zt-es');
    esIn.value = EARN_START;
    esIn.max = dayOf(Date.now());
    esIn.addEventListener('change', () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(esIn.value)) { esIn.value = EARN_START; return; }
      EARN_START = esIn.value;
      try { typeof GM_setValue === 'function' ? GM_setValue(EKEY, EARN_START) : localStorage.setItem(EKEY, EARN_START); } catch (e) {}
      showEarn('…', 'loading');
      updateEarn();
    });
    let lastHtml = '', lastHist = '', lastHol = '';
    const holEl = $('zt-hol');

    function setToday() { const t = dayOf(Date.now()); dIn.value = t; dIn.max = t; }
    setToday();

    function render() {
      const hol = holidayHtml();
      if (hol !== lastHol) { holEl.innerHTML = hol; lastHol = hol; }
      const c = compute();
      let h;
      if (!c.started) {
        h = `<div class="zt-hero"><span class="zt-big zero">0</span><span class="zt-mut">can upload today</span></div>
             <div class="zt-bar"><i style="width:0%"></i></div>
             <div class="zt-stats zt-mut"><span>0 / ${LIMIT} used</span><span>not started</span></div>
             <div class="zt-mut" style="margin-top:6px">Enter how many images you uploaded today (0 if none) and press Add to begin day 1.</div>`;
      } else {
        const pct = Math.min(100, Math.round(c.used / LIMIT * 100));
        const hero = `<div class="zt-hero"><span class="zt-big ${c.canToday ? '' : 'zero'}">${c.canToday}</span>
                        <span class="zt-mut">can upload today<br>allowance ${c.allowance} · done ${c.todayCount}</span></div>
                      <div class="zt-bar"><i style="width:${pct}%"></i></div>`;
        if (c.mode === 'period') {
          h = hero + `<div class="zt-stats"><span class="zt-mut">Used</span><b>${c.used} / ${LIMIT}</b></div>
             <div class="zt-stats"><span class="zt-mut">Day</span><b>${c.n} of ${WINDOW}</b></div>
             <div class="zt-stats"><span class="zt-mut">Days left</span><b>${c.daysLeft}</b></div>
             <div class="zt-mut" style="margin-top:6px">Unused images carry over. Rolling count starts ${c.rollingFrom}.</div>`;
        } else {
          h = hero + `<div class="zt-stats"><span class="zt-mut">Used (last ${WINDOW} days)</span><b>${c.used} / ${LIMIT}</b></div>
             <div class="zt-stats"><span class="zt-mut">Freed tomorrow</span><b>+${c.freedTomorrow}</b></div>`;
        }
      }
      if (h !== lastHtml) { info.innerHTML = h; lastHtml = h; }

      const hh = Object.keys(entries).sort().reverse().map(d =>
        `<div class="r"><span class="zt-mut">${d}</span><span>${entries[d]}<button data-del="${d}" title="Delete this day">✕</button></span></div>`
      ).join('') || '<div class="zt-mut">No entries yet.</div>';
      if (hh !== lastHist) { hist.innerHTML = hh; lastHist = hh; }
    }

    $('zt-go').onclick = () => {
      const n = parseInt(nIn.value, 10);
      const today = dayOf(Date.now());
      const d = dIn.value || today;
      if (!(n >= 0) || n > LIMIT) { alert('Enter a number between 0 and ' + LIMIT + '.'); return; }
      if (d > today) { alert('The date cannot be in the future.'); return; }
      const c = compute();
      const cap = c.started ? c.left : LIMIT;
      if (n > cap && !confirm('That is more than the ' + cap + ' images you have left. Add it anyway?')) return;
      entries[d] = (entries[d] || 0) + n;
      store.set(entries);
      nIn.value = 0; setToday();
      render();
    };
    hist.addEventListener('click', e => {
      const d = e.target && e.target.getAttribute && e.target.getAttribute('data-del');
      if (d && confirm('Delete the entry for ' + d + '?')) { delete entries[d]; store.set(entries); render(); }
    });
    $('zt-reset').onclick = () => {
      if (confirm('Delete ALL entries and start from zero?')) { entries = {}; store.set(entries); render(); }
    };
    box.querySelector('.zt-hd').onclick = () => {
      const bd = $('zt-bd'), hide = bd.style.display !== 'none';
      bd.style.display = hide ? 'none' : 'block';
      $('zt-tog').textContent = hide ? '+' : '–';
    };

    render();
    showEarn('…', 'loading');
    scheduleEarn(300);

    // refresh around midnight (Sri Lanka time) and re-attach if the site replaces the page body
    setInterval(() => {
      if (!document.body.contains(box)) { document.body.appendChild(box); earnEl = box.querySelector('#zt-earn'); }
      if (dIn.max !== dayOf(Date.now())) setToday();
      render();
    }, 30000);

    setInterval(updateEarn, EARN_REFRESH_MS);

    // the dashboard is a single-page app, so refresh earnings when the URL changes
    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname !== lastPath) { lastPath = location.pathname; scheduleEarn(500); }
    }, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
