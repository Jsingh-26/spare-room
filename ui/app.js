// Spare Room UI: a guided flow on one 3D stage.
//   Scan  ->  Scan complete  ->  Safe clean (pre-ticked, one button)  ->  Your picks (one card at a time)  ->  Done
// Plus three tools in the header: Apps, Startup and Virus check.
// It talks only to its own Rust backend through Tauri's local IPC.
import { createStage } from './scene.js';
import { icon } from './icons.js';
import { mockApi } from './mock.js';
import { createFx } from './fx.js';

const T = window.__TAURI__;
const api = T ? { invoke: T.core.invoke, listen: T.event.listen } : mockApi(); // plain browser: sample data

// group 'safe' is ticked for you after the scan; group 'pick' is yours to decide, nothing ticked.
const CATS = {
  user_temp:      { group: 'safe', name: 'Temp files',     color: '#FF922B', icon: 'file-clock',  what: 'Leftovers that apps forgot to remove.' },
  browser_cache:  { group: 'safe', name: 'Browser cache',  color: '#339AF0', icon: 'globe',       what: 'Saved copies of web pages. Logins, history and bookmarks stay.' },
  crash_dumps:    { group: 'safe', name: 'Crash reports',  color: '#FF6B6B', icon: 'bug',         what: 'Reports saved when apps crashed.' },
  duplicates:     { group: 'safe', name: 'Duplicates',     color: '#9775FA', icon: 'copy',        what: 'Extra copies of the same file. One copy of each is always kept.' },
  empty_folders:  { group: 'safe', name: 'Empty folders',  color: '#FCC419', icon: 'folder-x',    what: 'Folders with nothing in them.' },
  windows_temp:   { group: 'safe', name: 'Windows temp',   color: '#20C997', icon: 'monitor-cog', what: 'Windows’ own temporary files.' },
  update_cache:   { group: 'safe', name: 'Update files',   color: '#22B8CF', icon: 'refresh-cw',  what: 'Windows Update files that are already installed.' },
  recycle_bin:    { group: 'pick', name: 'Recycle Bin',    color: '#94D82D', icon: 'trash-2',     what: 'Empty it to get this space back.' },
  old_downloads:  { group: 'pick', name: 'Old downloads',  color: '#5C7CFA', icon: 'download',    what: 'Files in Downloads that haven’t changed in 90 days. Tick the ones you don’t need.' },
  large_files:    { group: 'pick', name: 'Large files',    color: '#F06595', icon: 'file-box',    what: 'Files over 1 GB in your folders. Tick only what you’re sure about.' },
  old_installers: { group: 'pick', name: 'Old installers', color: '#DA77F2', icon: 'package',     what: 'Setup files (.exe, .msi) in Downloads. The apps stay installed.' },
};
const ORDER = ['user_temp', 'browser_cache', 'crash_dumps', 'old_downloads', 'old_installers', 'duplicates', 'large_files', 'empty_folders', 'recycle_bin', 'windows_temp', 'update_cache'];
const LEFT = ['user_temp', 'browser_cache', 'crash_dumps', 'duplicates', 'empty_folders', 'windows_temp', 'update_cache'];
// The Recycle Bin comes last: what you pick before it waits there, so its card shows the true total
// and one press leaves it empty. (In 1.3 it came first, so every later pick refilled it.)
const PICK_ORDER = ['old_downloads', 'large_files', 'old_installers', 'recycle_bin'];
const METHOD = {
  recycle: ['rotate-ccw', 'Goes to the Recycle Bin, so you can restore it'],
  delete: ['refresh-cw', 'Deleted for good. It rebuilds itself when needed'],
  empty_bin: ['trash-2', 'Deleted for good'],
  remove_empty: ['folder-x', 'Removed. There is nothing in them to restore'],
};

const $ = (id) => document.getElementById(id);
const el = {
  body: document.body, steps: $('steps'), admin: $('admin'), tools: $('tools'), quick: $('quick'), orbs: $('orbs'), tip: $('tip'), badge: $('badge'), fx: $('fx'),
  head: $('headline'), kicker: $('kicker'), big: $('big'), sub: $('sub'), go: $('go'), alt: $('alt'),
  wrap: $('cardwrap'), card: $('card'), cIcon: $('c-icon'), cName: $('c-name'), cSize: $('c-size'), cStep: $('c-step'),
  cWhat: $('c-what'), cMethod: $('c-method'), cBody: $('c-body'), cNote: $('c-note'), cSkip: $('c-skip'), cGo: $('c-go'),
};

const fmt = (b) => {
  if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB';
  if (b >= 1e3) return (b / 1e3).toFixed(0) + ' KB';
  return Math.round(b) + ' B';
};
const base = (p) => p.split(/[\\/]/).pop();
const dir = (p) => p.slice(0, Math.max(0, p.length - base(p).length - 1));
const day = (s) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const S = {
  phase: 'idle', info: null, cats: [], cleaned: new Set(),
  safeOn: new Set(),          // safe categories ticked
  ticks: new Map(),           // pick category -> Set(paths) ticked on its card (always starts empty)
  queue: [], qi: 0,           // pick cards
  totals: { cleaned: 0, recycled: 0, skipped: 0 },
  scanning: '', sort: { key: 'size', dir: -1 },
};
const stage = createStage($('stage'));
const cat = (id) => S.cats.find((c) => c.id === id);
const locked = (c) => c.needs_admin && !S.info?.is_admin;
const has = (c) => c && (c.size > 0 || c.count > 0);
const safeCats = () => S.cats.filter((c) => CATS[c.id]?.group === 'safe' && has(c) && !S.cleaned.has(c.id));
const safeBytes = () => safeCats().filter((c) => S.safeOn.has(c.id) && !locked(c)).reduce((a, c) => a + c.size, 0);
const lockedBytes = () => safeCats().filter(locked).reduce((a, c) => a + c.size, 0);
const foundBytes = () => S.cats.filter((c) => !S.cleaned.has(c.id) && !locked(c)).reduce((a, c) => a + c.size, 0);
function tickedBytes(c) { const t = S.ticks.get(c.id); return t ? c.items.filter((i) => t.has(i.path)).reduce((a, i) => a + i.size, 0) : 0; }

// ---------- the category icons: fixed beside the jar, sized by what they hold ----------
const orbs = new Map();
function buildOrbs() {
  el.orbs.innerHTML = ''; orbs.clear();
  const ids = Object.keys(CATS).filter((id) => !(S.info?.packaged && (id === 'windows_temp' || id === 'update_cache')));
  for (const id of ids) {
    const m = CATS[id];
    const o = document.createElement('div');
    o.className = 'orb wait'; o.dataset.id = id; o.style.setProperty('--c', m.color);
    o.innerHTML = `<div class="ball"><i class="glow"></i>${icon(m.icon, 24, 1.7)}<span class="tick">${icon('check', 12, 3.4)}</span><span class="lockb">${icon('shield', 11, 2.4)}</span></div><div class="lbl"><b>${m.name}</b><span class="v">–</span></div>`;
    o.addEventListener('mouseenter', () => showTip(o, m.what));
    o.addEventListener('mouseleave', hideTip);
    o.addEventListener('click', () => orbClick(id));
    el.orbs.appendChild(o);
    orbs.set(id, { el: o, d: 40, dTo: 40, x: 0, y: 0, shrink: 0 });
  }
}
function orbSize(id) {
  const c = cat(id);
  if (!c || !has(c)) return 40;
  if (S.cleaned.has(id)) return 38;
  const max = Math.max(1, ...S.cats.map((x) => x.size));
  if (!c.size) return 52; // empty folders: a count, no bytes
  return 48 + 44 * Math.sqrt(c.size / max);
}
function paintOrbs() {
  for (const [id, o] of orbs) {
    const c = cat(id), m = CATS[id], e = o.el;
    const scanned = !!c, full = has(c), done = S.cleaned.has(id);
    e.classList.toggle('wait', !scanned);
    e.classList.toggle('empty', scanned && !full);
    e.classList.toggle('done', done);
    e.classList.toggle('busy', S.phase === 'scanning' && !scanned && ORDER.find((x) => !cat(x) && orbs.has(x)) === id);
    e.classList.toggle('lock', !!c && locked(c) && full);
    const on = (S.phase === 'safe' && m.group === 'safe' && S.safeOn.has(id) && full && !locked(c) && !done)
      || (S.phase === 'picks' && m.group === 'pick' && c && (c.method === 'empty_bin' ? id === S.queue[S.qi] : tickedBytes(c) > 0));
    e.classList.toggle('on', !!on);
    const focus = S.phase === 'picks' && id === S.queue[S.qi];
    e.classList.toggle('focus', focus);
    const dim = (S.phase === 'safe' && m.group === 'pick') || (S.phase === 'picks' && !focus) || (S.tool && S.phase !== 'cleaning');
    e.classList.toggle('dim', !!dim);
    if (!o.cleaning) {
      o.dTo = orbSize(id);
      e.querySelector('.v').textContent = !scanned ? (S.phase === 'scanning' || S.phase === 'idle' ? '–' : 'Not checked') : c.cut === 'skipped' ? 'Skipped' : done ? 'Cleaned' : !full ? 'Nothing' : c.size ? fmt(c.size) : `${c.count} folders`;
    }
  }
}
function orbClick(id) {
  const g = CATS[id].group;
  if (S.tool) return;
  if (S.phase === 'safe' && g === 'safe') openReview();
  else if (S.phase === 'picks' && g === 'pick' && S.queue.includes(id)) { S.qi = S.queue.indexOf(id); showCard(); }
}
let orbFit = 1;
function orbCols(span, carded) {
  const nl = LEFT.filter((id) => orbs.has(id)).length, nr = PICK_ORDER.filter((id) => orbs.has(id)).length;
  // Beside an open card width is short, so the icons stay in narrow columns and get smaller instead.
  if (carded) { const rows = Math.max(1, Math.floor(span / 64)); return { colsL: Math.max(nl > 4 ? 2 : 1, Math.min(3, Math.ceil(nl / rows))), colsR: 1 }; }
  const rows = Math.max(1, Math.floor(span / 78));
  return { colsL: Math.min(4, Math.max(nl > 4 ? 2 : 1, Math.ceil(nl / rows))), colsR: Math.min(4, Math.max(2, Math.ceil(nr / rows))) };
}
function layoutOrbs(t) {
  const j = stage.jar(); if (!j || !isFinite(j.cx)) return;
  const carded = el.body.classList.contains('carded');
  const left = LEFT.filter((id) => orbs.has(id)), right = PICK_ORDER.filter((id) => orbs.has(id));
  // The band the icons may use: below the header, above the headline.
  const y0 = BOX.hdr + 26, y1 = BOX.headTop - 30;
  const span = Math.max(120, y1 - y0);
  // Each column spreads its icons over the band. Short windows get more columns, so a ball and
  // its two-line label always fit.
  const { colsL, colsR } = orbCols(span, carded);
  const most = Math.max(Math.ceil(left.length / colsL), Math.ceil(right.length / colsR));
  // Short of room: smaller labels (the 'tight' look) and smaller balls, never overlapping.
  const cell = span / most, tight = cell < 72;
  el.body.classList.toggle('tight', tight);
  orbFit = Math.max(0.22, Math.min(1, (cell - (tight ? 30 : 40)) / 92));
  const place = (list, side, cols) => {
    for (let col = 0; col < cols; col++) {
      const mine = list.filter((_, k) => k % cols === col), step = span / mine.length;
      mine.forEach((id, i) => {
        const o = orbs.get(id), k = list.indexOf(id);
        o.x = j.cx + side * (j.r + 64 + col * Math.max(88, 104 * orbFit));
        o.y = y0 + step * (i + 0.5) + Math.sin(t * 1.4 + k * 1.7 + (side > 0 ? 2 : 0)) * 3;
      });
    }
  };
  place(left, -1, colsL);
  place(right, 1, colsR);
}
let lastT = 0;
stage.onFrame = (dt) => {
  const t = (lastT += dt);
  layoutOrbs(t);
  const k = orbFit * (el.body.classList.contains('carded') ? 0.86 : 1); // sized to the space they have
  for (const [, o] of orbs) {
    let target = Math.max(20, o.dTo * k);
    if (o.cleaning) target = (o.from + (o.to * k - o.from) * o.shrink);
    o.d += (target - o.d) * Math.min(1, dt * (o.cleaning ? 14 : 6));
    o.el.style.transform = `translate(${o.x}px, ${o.y}px)`;
    o.el.style.setProperty('--d', o.d.toFixed(1) + 'px');
  }
  fxFrame(dt);
  if (S.phase === 'cleaning' && cleanAnim) tickClean();
};

// ---------- cleaning: icons shrink while their contents travel into the jar ----------
const fx = createFx(el.fx, () => stage.pulse());
let spawnAcc = 0;
function fxFrame(dt) {
  if (S.phase === 'cleaning' && cleanAnim) {
    const j = stage.jar(), live = cleanAnim.ids.filter((id) => (orbs.get(id)?.shrink ?? 1) < 1 && has(cat(id)));
    // A steady stream from each section, taking turns, so every shape can be seen on its own.
    spawnAcc += dt * Math.min(14, 4.5 * live.length);
    const scale = Math.max(0.7, Math.min(1.15, j.r / 120));
    while (spawnAcc >= 1 && live.length) {
      spawnAcc -= 1;
      const id = live[(cleanAnim.turn = ((cleanAnim.turn || 0) + 1) % live.length)], o = orbs.get(id);
      fx.send(id, CATS[id].color, { x: o.x, y: o.y, d: o.d }, j, scale);
    }
    // The jar takes the colour of what is pouring in, one category after another.
    const k = Math.floor(performance.now() / 900) % Math.max(1, live.length);
    stage.tint(live.length ? CATS[live[k]].color : CATS[cleanAnim.ids[0]]?.color);
  }
  fx.frame(dt);
}
function celebrate(ids, big) {
  const j = stage.jar(), colors = ids.map((id) => CATS[id]?.color).filter(Boolean);
  const all = colors.length ? colors : ['#7EE3B9', '#FFD08A', '#9775FA', '#339AF0'];
  fx.confetti(j.cx, j.top + 10, all.concat(['#ffffff']), big ? 200 : 120, big ? 0.9 : 0.75);
  for (const id of ids) { const o = orbs.get(id); if (o) fx.confetti(o.x, o.y, [CATS[id].color, '#ffffff'], 26, 0.55); }
}
let cleanAnim = null;
const MIN_CLEAN_MS = 4200;
function tickClean() {
  const a = cleanAnim, p = Math.min(a.real, (performance.now() - a.start) / MIN_CLEAN_MS);
  a.p = p;
  for (const id of a.ids) {
    const o = orbs.get(id); if (!o) continue;
    o.shrink = p;
    const c = cat(id);
    o.el.querySelector('.v').textContent = c && c.size ? fmt(c.size - a.sizes[id] * p) : '';
  }
  el.big.textContent = fmt(Math.max(0, a.total * (1 - p)));
  el.sub.textContent = `${Math.round(p * 100)}%`;
}

function showTip(b, text) { const r = b.querySelector('.ball').getBoundingClientRect(); el.tip.textContent = text; el.tip.style.left = r.left + r.width / 2 + 'px'; el.tip.style.top = r.top + 'px'; el.tip.classList.add('show'); }
function hideTip() { el.tip.classList.remove('show'); }

// ---------- one function draws each phase ----------
function setPhase(p) { S.phase = p; el.body.dataset.phase = p; render(); placeStage(); }
function head(kicker, big, sub, tone) {
  el.kicker.textContent = kicker; el.big.textContent = big; el.sub.textContent = sub;
  el.head.className = 'headline' + (tone ? ' ' + tone : '');
}
function render() {
  const d = S.info?.drive;
  const step = { idle: 'scan', scanning: 'scan', found: 'scan', safe: 'safe', cleaning: S.inPicks ? 'picks' : 'safe', freed: 'safe', picks: 'picks', done: 'done' }[S.phase];
  const order = ['scan', 'safe', 'picks', 'done'];
  el.steps.querySelectorAll('li').forEach((li) => {
    const i = order.indexOf(li.dataset.s), n = order.indexOf(step);
    li.className = i === n ? 'now' : i < n ? 'past' : '';
  });
  el.alt.hidden = true; el.go.hidden = false; el.go.disabled = false; el.go.className = 'primary';
  el.go.classList.toggle('big', S.phase === 'idle');
  if (S.phase === 'idle') {
    head(d ? `Drive ${d.letter}` : '', d ? fmt(d.free) : '–', 'free');
    el.go.innerHTML = icon('sparkles', 20, 2) + 'Start cleaning';
  } else if (S.phase === 'scanning') {
    const t = S.tick, live = t && t.id && CATS[t.id];
    const detail = live && t.files ? ` · ${t.files.toLocaleString()} files${t.hashed ? `, ${fmt(t.hashed)} compared` : ''}` : '';
    head('Scanning', fmt(foundBytes()), S.stopping ? 'Stopping…' : (live ? CATS[t.id].name : S.scanning || 'Looking') + detail, 'hot');
    // You can always stop: Skip leaves out the check that is running, Stop ends the scan.
    el.go.className = 'ghost'; el.go.innerHTML = icon('x', 16, 2.2) + (S.stopping ? 'Stopping…' : 'Stop scan'); el.go.disabled = !!S.stopping;
    el.alt.hidden = !live || S.stopping; if (live) el.alt.textContent = `Skip ${CATS[t.id].name.toLowerCase()}`;
  } else if (S.phase === 'found') {
    const stopped = S.cats.some((c) => c.cut === 'stopped') || ORDER.some((id) => orbs.has(id) && !cat(id));
    const cutNotes = S.cats.filter((c) => c.cut && c.cut !== 'stopped').map((c) => `${CATS[c.id].name}: ${c.cut === 'skipped' ? 'skipped' : c.cut === 'time' ? 'checked the biggest first, then stopped at its time limit' : 'stopped at its file limit'}`);
    head(stopped ? 'Scan stopped' : 'Scan complete', fmt(foundBytes()), [stopped ? 'found before you stopped it' : 'found on your PC', ...cutNotes].join(' · '), 'ok');
    el.go.textContent = 'Next';
  } else if (S.phase === 'safe') {
    const b = safeBytes(), lk = lockedBytes();
    head('Safe to clean', fmt(b), b ? 'Temp files, caches and extra copies. Nothing you need.' + (lk ? ` ${fmt(lk)} more with admin.` : '') : 'Nothing here needs cleaning.', 'hot');
    el.go.textContent = b ? `Clean ${fmt(b)}` : 'Next'; el.go.classList.add('mint');
    el.alt.hidden = !b; el.alt.textContent = 'Review';
  } else if (S.phase === 'cleaning') {
    el.kicker.textContent = 'Cleaning'; el.head.className = 'headline hot';
  } else if (S.phase === 'freed') {
    head('Cleaned', '+' + fmt(S.totals.cleaned), S.queue.length ? 'Next: a few things only you can decide' : '', 'ok');
    el.go.hidden = true;
  } else if (S.phase === 'picks') {
    head('Your picks', '+' + fmt(S.totals.cleaned), 'cleaned so far', S.totals.cleaned ? 'ok' : '');
    el.go.hidden = true;
  } else if (S.phase === 'done') {
    head('All done', '+' + fmt(S.totals.cleaned), doneNote(), 'ok');
    el.go.textContent = 'Scan again';
    const b = S.bin;
    if (b && b.count > 0) { el.alt.hidden = false; el.alt.innerHTML = icon('trash-2', 16, 2) + `Empty Recycle Bin · ${fmt(b.size)}`; }
  }
  renderTools(); paintOrbs(); levels();
}
// One plain line under "All done": what still waits, and why anything was left.
function doneNote() {
  const n = [];
  const b = S.bin;
  if (b && b.count > 0) n.push(`${fmt(b.size)} waits in the Recycle Bin, so you can still get it back`);
  else if (S.cleaned.has('recycle_bin')) n.push('The Recycle Bin is empty');
  if (S.binLeft) n.push(`Windows kept ${fmt(S.binLeft)} in the bin`);
  const sk = Object.entries(S.skips);
  if (sk.length) {
    const open = sk.some(([id]) => id === 'browser_cache');
    n.push(sk.map(([id, k]) => `${k} ${CATS[id]?.name.toLowerCase() || id} in use`).join(', ') + (open ? '. Close your browser and scan again to clear them' : ', left as they are'));
  }
  return n.join(' · ') || 'Space back';
}
function renderTools() {
  const pk = !!S.info?.packaged, busy = S.phase === 'scanning' || S.phase === 'cleaning';
  const tb = (k, ic, label) => {
    const b = el.tools.querySelector(`[data-tool=${k}]`); b.innerHTML = icon(ic, 15, 2) + `<span>${label}</span>`; b.title = label; b.classList.toggle('now', S.tool === k); b.disabled = busy;
    const q = el.quick.querySelector(`[data-tool=${k}]`); q.innerHTML = `<i>${icon(ic, 22, 1.8)}</i><span>${label}</span>`; q.classList.toggle('now', S.tool === k);
  };
  tb('apps', 'layout-grid', 'Apps'); tb('startup', 'rocket', 'Startup'); tb('virus', 'shield-check', 'Virus check'); tb('auto', 'calendar-clock', 'Auto clean'); tb('settings', 'settings', 'Settings');
  el.admin.hidden = pk;
  const a = S.info?.is_admin;
  el.admin.classList.toggle('on', !!a);
  el.admin.innerHTML = icon(a ? 'shield-check' : 'shield', 15, 2) + (a ? 'Admin' : 'Run as admin');
  el.admin.title = a ? 'Running as administrator' : 'Restart with admin rights to clean Windows files too';
}
function levels() {
  const d = S.info?.drive; if (!d || !d.total) return;
  const min = (x) => (x > 0 ? Math.max(x, 0.015) : 0);
  let sel = 0;
  if (S.phase === 'safe') sel = safeBytes();
  if (S.phase === 'picks') { const c = cat(S.queue[S.qi]); if (c) sel = c.method === 'empty_bin' ? c.size : tickedBytes(c); }
  const f = S.phase === 'idle' ? 0 : min(foundBytes() / d.total);
  stage.setLevels((d.total - d.free) / d.total, f, Math.min(f, min(sel / d.total)));
}

// ---------- scan ----------
async function scan() {
  closeCard(); el.badge.classList.remove('show');
  Object.assign(S, { inPicks: false, cats: [], cleaned: new Set(), safeOn: new Set(), ticks: new Map(), queue: [], qi: 0, totals: { cleaned: 0, recycled: 0, skipped: 0 }, skips: {}, bin: null, binLeft: 0, scanning: '', tick: null, stopping: false });
  buildOrbs();
  setPhase('scanning'); stage.setScanning(true);
  const un = await api.listen('scan-progress', (e) => {
    const c = e.payload; if (!cat(c.id)) S.cats.push(c);
    const o = orbs.get(c.id); if (o && has(c)) { o.el.classList.remove('pop'); void o.el.offsetWidth; o.el.classList.add('pop'); }
    const next = ORDER.find((x) => !cat(x) && orbs.has(x)); S.scanning = next ? CATS[next].name : 'Finishing'; render();
  });
  const unTick = await api.listen('scan-tick', (e) => { if (S.phase === 'scanning') { S.tick = e.payload; render(); } });
  try {
    S.cats = await api.invoke('scan');
    S.info = await api.invoke('system_info');
  } catch (err) { S.scanning = 'Scan failed: ' + err; }
  un && un(); unTick && unTick(); S.tick = null; S.stopping = false;
  stage.setScanning(false);
  // The scan is over: the colour stops, a ring sweeps the floor and a check pops up.
  for (const c of safeCats()) if (!locked(c)) S.safeOn.add(c.id);
  S.queue = PICK_ORDER.filter((p) => has(cat(p)));
  setPhase('found');
  stage.flash(); el.badge.innerHTML = icon('check', 58, 3); el.badge.classList.add('show');
  el.head.classList.remove('pop'); void el.head.offsetWidth; el.head.classList.add('pop');
  autoNext = window.__hold ? 0 : setTimeout(toSafe, 3200);
}
let autoNext = 0;
function toSafe() {
  clearTimeout(autoNext); el.badge.classList.remove('show');
  if (!safeCats().length) return toPicks();
  setPhase('safe');
}

// ---------- clean ----------
async function clean(picks, ids, bytes) {
  hideTip();
  cleanAnim = { ids, start: performance.now(), real: 0, p: 0, total: bytes, sizes: {} };
  for (const id of ids) { const o = orbs.get(id), c = cat(id); cleanAnim.sizes[id] = bytes === undefined ? 0 : (picks.find((p) => p.category === id)?.bytes ?? c?.size ?? 0); if (o) {
      const left = Math.max(0, (c?.size || 0) - cleanAnim.sizes[id]), max = Math.max(1, ...S.cats.map((x) => x.size));
      o.cleaning = true; o.from = o.d; o.shrink = 0; o.to = left > 0 ? 48 + 44 * Math.sqrt(left / max) : 38;
    } }
  setPhase('cleaning'); el.big.textContent = fmt(bytes);
  const un = await api.listen('clean-progress', (e) => { const [d, t] = e.payload; if (t) cleanAnim.real = Math.min(0.97, d / t); });
  let rep = { freed: 0, recycled: 0, skipped: 0 };
  try { rep = await api.invoke('clean', { picks: picks.map(({ category, paths }) => ({ category, paths })) }); } catch (err) { el.sub.textContent = 'Clean failed: ' + err; await wait(1500); }
  un && un();
  cleanAnim.real = 1;
  while (cleanAnim.p < 1) await wait(50);
  S.totals.cleaned += rep.freed + rep.recycled; S.totals.recycled += rep.recycled; S.totals.skipped += rep.skipped;
  for (const [id, r] of Object.entries(rep.by_cat || {})) if (r.skipped && id !== 'recycle_bin') S.skips[id] = (S.skips[id] || 0) + r.skipped;
  if (rep.bin_items_after !== undefined) S.bin = { size: rep.bin_after, count: rep.bin_items_after };
  if (rep.bin_left) S.binLeft = rep.bin_left;
  for (const id of ids) { const o = orbs.get(id); if (o) o.cleaning = false; }
  cleanAnim = null;
  S.info = await api.invoke('system_info');
  celebrate(ids);
  setTimeout(() => stage.tint(null), 1500);
  return rep;
}
async function cleanSafe() {
  const ids = safeCats().filter((c) => S.safeOn.has(c.id) && !locked(c)).map((c) => c.id);
  if (!ids.length) return toPicks();
  const picks = ids.map((id) => { const c = cat(id); return { category: id, paths: c.review ? c.items.map((i) => i.path) : [], bytes: c.size }; });
  closeCard();
  await clean(picks, ids, safeBytes());
  ids.forEach((id) => S.cleaned.add(id));
  setPhase('freed'); el.head.classList.remove('pop'); void el.head.offsetWidth; el.head.classList.add('pop');
  await wait(2200);
  toPicks();
}
function toPicks() {
  S.queue = PICK_ORDER.filter((p) => has(cat(p)) && !S.cleaned.has(p));
  if (!S.queue.length) { setPhase('done'); stage.flash(); return; }
  S.qi = 0; S.inPicks = true; setPhase('picks'); showCard();
}

// ---------- the card on the right ----------
let cardMode = 'pick';
// Fits the jar between the header and the headline, at any window size or Windows scaling,
// and leaves room above it for the shapes that fly in over the rim.
const BOX = { hdr: 64, headTop: 600, top: 0, bottom: 0, left: 0, right: 0 };
function placeStage() {
  const W = innerWidth, H = innerHeight;
  const carded = el.body.classList.contains('carded');
  BOX.hdr = document.querySelector('.top').getBoundingClientRect().bottom;
  BOX.headTop = el.head.offsetTop;
  fx.setCeiling(BOX.hdr + 2);
  const head = Math.max(46, Math.min(90, H * 0.09));           // room for shapes arcing over the rim
  let top = BOX.hdr + head, bottom = BOX.headTop - 24;
  let h = Math.min(bottom - top, H * 0.46);
  // Beside an open card the jar and its icons must fit in what is left of the width.
  const cw = carded ? el.wrap.getBoundingClientRect().width + 24 : 0;
  const avail = W - cw - 24;
  const { colsL, colsR } = orbCols(Math.max(120, BOX.headTop - 30 - BOX.hdr - 26), carded);
  const sideW = (cols) => 64 + (cols - 1) * 96 + 64;
  // Shrink the jar until it and its icons fit in the width there is.
  let r = stage.measure(bottom - h, bottom).r;
  while (h > 90 && 2 * r + sideW(colsL) + sideW(colsR) + 20 > avail) { h -= 8; r = stage.measure(bottom - h, bottom).r; }
  top = bottom - h;
  r = stage.fit(top, bottom).r;
  BOX.top = top; BOX.bottom = bottom;
  // Horizontal place: centred, or in the space left of the card with room for the left icons.
  let dx = 0;
  if (carded) {
    const roomL = r + sideW(colsL) + 8, roomR = r + sideW(colsR) + 8;
    const cx = Math.max(roomL, Math.min((W - cw) / 2, W - cw - roomR));
    dx = cx - W / 2;
  }
  stage.shiftPx(dx, r / 1.25);
  el.body.style.setProperty('--dx', dx + 'px');
}
addEventListener('resize', placeStage);
function openCard() { el.wrap.setAttribute('aria-hidden', 'false'); el.body.classList.add('carded'); placeStage(); }
function closeCard() {
  if (S.phase !== 'cleaning') stage.tint(null);
  el.card.classList.remove('in'); el.wrap.setAttribute('aria-hidden', 'true'); el.body.classList.remove('carded'); placeStage();
  if (S.tool) {
    if (S.tool === 'settings' && ST.welcome) { ST.welcome = false; api.invoke('settings_set', { what: 'welcomed', on: true }).catch(() => {}); }
    S.tool = null; if (stripResolve) endStrip(false);
    render();
    if (S.phase === 'picks') showCard(); // back to the card you were on
  }
}
async function flip(fill) {
  if (el.card.classList.contains('in')) { el.card.classList.remove('in'); el.card.classList.add('out'); await wait(320); }
  el.card.classList.remove('out'); el.card.style.transition = 'none'; el.card.classList.remove('in'); void el.card.offsetWidth; el.card.style.transition = '';
  el.card.className = 'card'; el.cMethod.innerHTML = ''; el.cNote.textContent = ''; el.cStep.textContent = ''; el.cBody.innerHTML = '';
  el.cSkip.hidden = false; el.cGo.hidden = false; el.cGo.disabled = false; el.cGo.className = 'primary';
  fill(); openCard(); requestAnimationFrame(() => el.card.classList.add('in'));
}
function cardHead(ic, color, name, size) {
  el.cIcon.innerHTML = icon(ic, 22, 1.7); el.cIcon.style.setProperty('--c', color || '#FFB25B');
  el.cName.textContent = name; el.cSize.textContent = size;
}
function method(c) { const [mi, mt] = METHOD[c.method]; el.cMethod.innerHTML = icon(mi, 15, 2) + `<span>${mt}</span>`; }

// A sortable list, like File Explorer's details view.
function table(cols, rows, opts) {
  // cols: [{key, label, cls, val(row) -> sortable, cell(row) -> html}], rows: data, opts: {checks:Set|null, id(row), sort, onTick, onSort, extra(row)->html}
  const wrap = document.createElement('div'); wrap.className = 'tbl';
  const { sort } = opts;
  const sorted = [...rows].sort((a, b) => {
    const c = cols.find((x) => x.key === sort.key) || cols[0];
    const va = c.val(a), vb = c.val(b);
    return (typeof va === 'string' ? va.localeCompare(vb, undefined, { sensitivity: 'base' }) : va - vb) * sort.dir;
  });
  const grid = (opts.checks ? '26px ' : '') + cols.map((c) => c.w).join(' ');
  const hd = document.createElement('div'); hd.className = 'tr th'; hd.style.gridTemplateColumns = grid;
  if (opts.checks) {
    const all = rows.length && rows.every((r) => opts.checks.has(opts.id(r))), some = rows.some((r) => opts.checks.has(opts.id(r)));
    hd.innerHTML = `<span class="ck ${all ? 'on' : some ? 'part' : ''}" data-all title="${all ? 'Untick all' : 'Tick all'}">${icon('check', 13, 3)}</span>`;
  }
  for (const c of cols) {
    const s = document.createElement('button'); s.type = 'button'; s.className = 'sort ' + (c.cls || '');
    s.innerHTML = esc(c.label) + (sort.key === c.key ? icon(sort.dir < 0 ? 'chevron-down' : 'chevron-up', 13, 2.2) : '');
    s.onclick = () => opts.onSort(c.key);
    hd.appendChild(s);
  }
  wrap.appendChild(hd);
  const body = document.createElement('div'); body.className = 'tb';
  for (const r of sorted.slice(0, 1500)) {
    const tr = document.createElement('div'); tr.className = 'tr'; tr.style.gridTemplateColumns = grid;
    const id = opts.id(r);
    tr.innerHTML = (opts.checks ? `<span class="ck ${opts.checks.has(id) ? 'on' : ''}">${icon('check', 13, 3)}</span>` : '') + cols.map((c) => `<span class="td ${c.cls || ''}">${c.cell(r)}</span>`).join('');
    if (opts.checks) tr.onclick = (e) => { if (e.target.closest('button')) return; opts.onTick(id); };
    opts.bind && opts.bind(tr, r);
    body.appendChild(tr);
  }
  if (!rows.length) body.innerHTML = `<div class="emptyrow">${esc(opts.empty || 'Nothing here.')}</div>`;
  wrap.appendChild(body);
  const allBtn = hd.querySelector('[data-all]');
  if (allBtn) allBtn.onclick = () => opts.onAll(!rows.every((r) => opts.checks.has(opts.id(r))));
  return wrap;
}

function showCard() {
  cardMode = 'pick';
  const id = S.queue[S.qi], c = cat(id), m = CATS[id];
  stage.tint(m.color);
  flip(() => {
    cardHead(m.icon, m.color, m.name, c.method === 'empty_bin' ? `${fmt(c.size)} · ${c.count.toLocaleString()} items` : `${fmt(c.size)} · ${c.count.toLocaleString()} files`);
    el.cStep.textContent = `${S.qi + 1} of ${S.queue.length}`;
    el.cWhat.textContent = m.what; method(c);
    el.cSkip.textContent = S.qi + 1 < S.queue.length ? 'Skip' : 'Skip and finish';
    if (c.method === 'empty_bin') {
      el.card.classList.add('compact');
      const just = S.totals.recycled;
      el.cWhat.textContent = just
        ? `It now holds the ${fmt(just)} you just cleaned, plus anything that was there before. Empty it to get the space back. This can’t be undone.`
        : m.what + ' This can’t be undone.';
      el.cSkip.textContent = 'Keep for now';
      updateCardGo();
      // The bin may have changed since the scan, so show what it holds now.
      api.invoke('bin_size').then(([size, count]) => {
        c.size = size; c.count = count; S.bin = { size, count };
        if (!count) { S.qi++; nextCard(); return; }
        el.cSize.textContent = `${fmt(size)} · ${count.toLocaleString()} items`; updateCardGo(); levels(); paintOrbs();
      }).catch(() => {});
      return;
    }
    el.card.classList.add('wide');
    if (!S.ticks.has(id)) S.ticks.set(id, new Set()); // nothing is ticked for you on these cards
    drawFiles();
  });
}
function drawFiles() {
  const id = S.queue[S.qi], c = cat(id), t = S.ticks.get(id);
  const cols = [
    { key: 'name', label: 'Name', w: 'minmax(0,1fr)', val: (r) => base(r.path), cell: (r) => `<span class="nm"><b title="${esc(r.path)}">${esc(base(r.path))}</b><small>${esc(dir(r.path))}</small></span><button class="open" type="button" title="Show in File Explorer">${icon('folder-open', 15, 1.8)}</button>` },
    { key: 'size', label: 'Size', w: '78px', cls: 'num', val: (r) => r.size, cell: (r) => fmt(r.size) },
    { key: 'modified', label: 'Modified', w: '98px', cls: 'num', val: (r) => r.modified || 0, cell: (r) => day(r.modified) },
    { key: 'created', label: 'Created', w: '98px', cls: 'num', val: (r) => r.created || 0, cell: (r) => day(r.created) },
  ];
  el.cBody.innerHTML = '';
  el.cBody.appendChild(table(cols, c.items, {
    checks: t, id: (r) => r.path, sort: S.sort,
    onTick: (p) => { t.has(p) ? t.delete(p) : t.add(p); drawFiles(); },
    onAll: (on) => { if (on) c.items.forEach((i) => t.add(i.path)); else t.clear(); drawFiles(); },
    onSort: (k) => { S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === 'name' ? 1 : -1) }; drawFiles(); },
    bind: (tr, r) => { tr.querySelector('.open').onclick = (e) => { e.stopPropagation(); api.invoke('show_in_explorer', { path: r.path }); }; },
  }));
  if (c.truncated) el.cBody.insertAdjacentHTML('beforeend', `<div class="emptyrow">Showing the ${c.items.length.toLocaleString()} biggest of ${c.count.toLocaleString()}.</div>`);
  updateCardGo(); paintOrbs(); levels();
}
function updateCardGo() {
  const c = cat(S.queue[S.qi]);
  if (c.method === 'empty_bin') { el.cGo.textContent = `Empty it · ${fmt(c.size)}`; el.cGo.disabled = false; return; }
  const n = S.ticks.get(c.id)?.size || 0;
  el.cNote.textContent = n ? '' : 'Nothing is ticked';
  el.cGo.textContent = n ? `Clean ${n} · ${fmt(tickedBytes(c))}` : 'Tick what can go';
  el.cGo.disabled = n === 0;
}
async function nextCard() {
  // The bin may have been empty at scan time and filled during this clean: offer it at the end.
  if (S.qi >= S.queue.length && !S.queue.includes('recycle_bin') && !S.cleaned.has('recycle_bin') && S.bin?.count > 0) {
    const c = cat('recycle_bin'); if (c) { c.size = S.bin.size; c.count = S.bin.count; S.queue.push('recycle_bin'); }
  }
  if (S.qi >= S.queue.length) { closeCard(); setPhase('done'); stage.flash(); if (S.totals.cleaned) celebrate([...S.cleaned], true); return; }
  setPhase('picks'); showCard();
}

// Review of the safe group: every pre-ticked category, one tick each.
function openReview() {
  cardMode = 'review';
  flip(() => {
    cardHead('sparkles', '#7EE3B9', 'Safe to clean', fmt(safeBytes()));
    el.cWhat.textContent = 'All ticked for you. Untick anything you want to keep.';
    el.cMethod.innerHTML = icon('rotate-ccw', 15, 2) + '<span>Duplicates and empty folders go to the Recycle Bin. Temp files and caches are deleted for good.</span>';
    const list = document.createElement('div'); list.className = 'tbl';
    const body = document.createElement('div'); body.className = 'tb';
    for (const c of safeCats()) {
      const lk = locked(c), m = CATS[c.id];
      const tr = document.createElement('div'); tr.className = 'tr'; tr.style.gridTemplateColumns = '26px 12px minmax(0,1fr) 90px';
      tr.innerHTML = `<span class="ck ${S.safeOn.has(c.id) && !lk ? 'on' : ''}">${icon('check', 13, 3)}</span><i class="dot" style="--c:${m.color}"></i><span class="nm"><b>${esc(m.name)}</b><small>${esc(lk ? 'Needs admin' : c.id === 'duplicates' ? `${c.count} extra copies · one of each kept` : m.what)}</small></span><span class="td num">${c.size ? fmt(c.size) : `${c.count} folders`}</span>`;
      tr.onclick = () => { if (lk) return relaunch(); S.safeOn.has(c.id) ? S.safeOn.delete(c.id) : S.safeOn.add(c.id); tr.querySelector('.ck').classList.toggle('on'); el.cSize.textContent = fmt(safeBytes()); render(); };
      body.appendChild(tr);
    }
    list.appendChild(body); el.cBody.appendChild(list);
    el.cSkip.textContent = 'Close'; el.cGo.textContent = 'Done';
  });
}

// ---------- tools: Apps, Startup, Virus check ----------
const TOOL = { apps: openApps, startup: openStartup, virus: openVirus, auto: openAuto, settings: openSettings };
document.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => {
  const k = b.dataset.tool;
  if (S.tool === k) { closeCard(); return; }
  clearTimeout(autoNext); el.badge.classList.remove('show');
  S.tool = k; cardMode = k; render(); TOOL[k]();
});

const A = { list: null, sel: new Set(), filter: 'all', sort: { key: 'size', dir: -1 }, queue: [], busy: false, results: new Map() };
async function openApps() {
  await flip(() => {
    el.card.classList.add('wide');
    cardHead('layout-grid', '#5C7CFA', 'Apps', 'Looking…');
    el.cWhat.textContent = S.info?.packaged
      ? 'Apps on this PC, biggest first. To remove one, open Installed apps in Windows Settings.'
      : 'Remove apps you don’t use. Each one is removed by its own uninstaller, and you confirm each one.';
    el.cSkip.textContent = 'Close';
    el.cBody.innerHTML = '<div class="emptyrow">Reading the list of installed apps…</div>';
    el.cGo.disabled = true; el.cGo.textContent = 'Uninstall';
  });
  A.list = await api.invoke('list_apps').catch(() => []);
  A.sel = new Set([...A.sel].filter((id) => A.list.some((a) => a.id === id)));
  if (S.tool === 'apps') drawApps();
}
function drawApps() {
  const pk = !!S.info?.packaged;
  const all = A.list || [], rows = A.filter === 'flag' ? all.filter((a) => a.often_unneeded) : all;
  const nFlag = all.filter((a) => a.often_unneeded).length;
  el.cSize.textContent = `${all.length} apps · ${fmt(all.reduce((s, a) => s + a.size, 0))}`;
  el.cMethod.innerHTML = `<div class="seg"><button type="button" data-f="all" class="${A.filter === 'all' ? 'on' : ''}">All apps</button><button type="button" data-f="flag" class="${A.filter === 'flag' ? 'on' : ''}">Often unneeded · ${nFlag}</button></div>`;
  el.cMethod.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { A.filter = b.dataset.f; drawApps(); });
  const cols = [
    { key: 'name', label: 'Name', w: 'minmax(0,1fr)', val: (a) => a.name, cell: (a) => `<span class="nm"><b>${esc(a.name)}${a.often_unneeded ? ' <em class="flag">Often unneeded</em>' : ''}${A.results.has(a.id) ? ` <em class="res">${esc(A.results.get(a.id))}</em>` : ''}</b><small>${esc([a.publisher, a.kind === 'store' ? 'Store app' : '', a.version].filter(Boolean).join(' · '))}</small></span>` },
    { key: 'size', label: 'Size', w: '78px', cls: 'num', val: (a) => a.size, cell: (a) => (a.size ? fmt(a.size) : '–') },
    { key: 'installed', label: 'Installed', w: '98px', cls: 'num', val: (a) => a.installed || 0, cell: (a) => day(a.installed) },
  ];
  el.cBody.innerHTML = '';
  el.cBody.appendChild(table(cols, rows, {
    checks: pk ? null : A.sel, id: (a) => a.id, sort: A.sort, empty: 'No apps to show.',
    onTick: (id) => { if (A.busy) return; A.sel.has(id) ? A.sel.delete(id) : A.sel.add(id); drawApps(); },
    onAll: (on) => { if (A.busy) return; rows.forEach((a) => (on ? A.sel.add(a.id) : A.sel.delete(a.id))); drawApps(); },
    onSort: (k) => { A.sort = { key: k, dir: A.sort.key === k ? -A.sort.dir : (k === 'name' ? 1 : -1) }; drawApps(); },
  }));
  if (pk) { el.cGo.disabled = false; el.cGo.textContent = 'Open Installed apps'; return; }
  if (!A.busy) {
    const n = A.sel.size;
    el.cNote.textContent = n ? '' : 'Tick the apps you want to remove';
    el.cGo.disabled = n === 0; el.cGo.textContent = n ? `Uninstall ${n}` : 'Uninstall';
  }
}
async function uninstallQueue() {
  A.busy = true; A.queue = (A.list || []).filter((a) => A.sel.has(a.id));
  for (const a of A.queue) {
    if (S.tool !== 'apps') break;
    // One at a time, and the person confirms each one here first.
    const ok = await confirmStrip(`Uninstall ${a.name}?`, a.kind === 'store' ? 'Windows removes it, the same way Settings does.' : 'Its own uninstaller opens next, and it may ask you to confirm too.', 'Uninstall', 'Skip');
    if (S.tool !== 'apps') break;
    if (!ok) { A.sel.delete(a.id); continue; }
    el.cNote.textContent = `Waiting for ${a.name} to finish uninstalling…`; el.cGo.disabled = true; el.cSkip.disabled = true;
    try {
      const r = await api.invoke('uninstall_app', { id: a.id });
      A.results.set(a.id, r.removed ? 'Removed' : 'Still installed');
    } catch (e) { A.results.set(a.id, 'Didn’t start'); }
    el.cSkip.disabled = false; A.sel.delete(a.id); drawApps();
  }
  A.busy = false; el.cNote.textContent = '';
  A.list = await api.invoke('list_apps').catch(() => A.list);
  for (const id of [...A.results.keys()]) if (A.results.get(id) === 'Removed' && !A.list.some((a) => a.id === id)) A.results.delete(id);
  if (S.tool === 'apps') drawApps();
}
let stripResolve = null;
function confirmStrip(title, sub, yes, no) {
  return new Promise((res) => {
    stripResolve = res;
    el.cNote.innerHTML = `<b>${esc(title)}</b> ${esc(sub)}`;
    el.cSkip.textContent = no; el.cGo.textContent = yes; el.cGo.disabled = false; el.cGo.classList.add('danger');
  });
}
function endStrip(v) { const r = stripResolve; stripResolve = null; el.cGo.classList.remove('danger'); el.cSkip.textContent = 'Close'; el.cNote.textContent = ''; r && r(v); }

const SU = { list: null, sort: { key: 'name', dir: 1 }, err: '' };
async function openStartup() {
  await flip(() => {
    el.card.classList.add('wide');
    cardHead('rocket', '#FF922B', 'Startup apps', 'Looking…');
    el.cWhat.textContent = S.info?.packaged
      ? 'Apps that start when you sign in. To switch one off, open Startup apps in Windows Settings.'
      : 'Switch off what you don’t need the moment you sign in. The app stays installed, and you can switch it back on any time.';
    el.cSkip.textContent = 'Close';
    el.cGo.hidden = !S.info?.packaged; el.cGo.textContent = 'Open Startup apps';
  });
  SU.list = await api.invoke('startup_list').catch(() => []);
  if (S.tool === 'startup') drawStartup();
}
function drawStartup() {
  const pk = !!S.info?.packaged, list = SU.list || [];
  el.cSize.textContent = `${list.length} start with Windows · ${list.filter((a) => a.enabled).length} on`;
  el.cMethod.innerHTML = SU.err ? `${icon('triangle-alert', 15, 2)}<span>${esc(SU.err)}</span>` : '';
  const cols = [
    { key: 'name', label: 'Name', w: 'minmax(0,1fr)', val: (a) => a.name, cell: (a) => `<span class="nm"><b>${esc(a.name)}</b><small title="${esc(a.command)}">${esc(a.command)}</small></span>` },
    { key: 'scope', label: 'For', w: '82px', val: (a) => a.scope, cell: (a) => (a.scope === 'you' ? 'You' : 'Everyone') },
    { key: 'enabled', label: 'Starts', w: '92px', val: (a) => (a.enabled ? 1 : 0), cell: (a) => `<button class="sw ${a.enabled ? 'on' : ''}" type="button" ${pk || a.needs_admin ? 'disabled' : ''} title="${a.needs_admin ? 'Needs admin: press Run as admin first' : a.enabled ? 'Switch off' : 'Switch on'}"><i></i></button>${a.needs_admin ? icon('shield', 13, 2.2) : ''}` },
  ];
  el.cBody.innerHTML = '';
  el.cBody.appendChild(table(cols, list, {
    checks: null, id: (a) => a.id, sort: SU.sort, empty: 'Nothing starts with Windows.',
    onSort: (k) => { SU.sort = { key: k, dir: SU.sort.key === k ? -SU.sort.dir : 1 }; drawStartup(); },
    bind: (tr, a) => {
      const sw = tr.querySelector('.sw');
      sw.onclick = async () => {
        try { await api.invoke('startup_set', { id: a.id, on: !a.enabled }); a.enabled = !a.enabled; SU.err = ''; }
        catch (e) { SU.err = String(e); }
        drawStartup();
      };
    },
  }));
}

const V = { state: 'ready', res: null, t0: 0 };
function openVirus() {
  flip(() => {
    cardHead('shield-check', '#20C997', 'Virus check', 'Microsoft Defender quick scan');
    el.cWhat.textContent = 'Spare Room asks Microsoft Defender, which is built into Windows, to run a quick scan. It takes a few minutes. Spare Room has no virus scanner of its own.';
    el.cSkip.textContent = 'Close';
    drawVirus();
  });
}
function drawVirus() {
  el.cGo.classList.remove('danger');
  if (V.state === 'ready') {
    el.cBody.innerHTML = `<div class="vbox"><div class="radar idle">${icon('shield-check', 40, 1.6)}</div><p>Ready when you are.</p></div>`;
    el.cGo.hidden = false; el.cGo.disabled = false; el.cGo.textContent = 'Run quick scan';
  } else if (V.state === 'running') {
    el.cBody.innerHTML = `<div class="vbox"><div class="radar"><i></i>${icon('shield', 40, 1.6)}</div><p>Defender is scanning<span id="vt"></span></p></div>`;
    el.cGo.disabled = true; el.cGo.textContent = 'Scanning…';
  } else {
    const r = V.res || { outcome: 'unavailable', detail: '' };
    const look = { clean: ['circle-check', 'ok', 'No threats found', 'Defender finished its quick scan and found nothing.'],
      threats: ['triangle-alert', 'bad', 'Defender found something', 'Open Windows Security to see what it found and remove it.'],
      unavailable: ['shield-alert', 'warn', 'Defender couldn’t run the scan', 'Another antivirus may be in charge of this PC, or Defender is switched off. Windows Security shows which.'] }[r.outcome];
    el.cBody.innerHTML = `<div class="vbox ${look[1]}"><div class="radar done">${icon(look[0], 40, 1.8)}</div><h3>${look[2]}</h3><p>${look[3]}</p>${r.detail ? `<pre>${esc(r.detail)}</pre>` : ''}</div>`;
    el.cGo.disabled = false; el.cGo.textContent = r.outcome === 'clean' ? 'Scan again' : 'Open Windows Security';
  }
}
async function runVirus() {
  V.state = 'running'; V.t0 = performance.now(); drawVirus();
  const tick = setInterval(() => { const s = Math.round((performance.now() - V.t0) / 1000), e = document.getElementById('vt'); if (e) e.textContent = ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 500);
  V.res = await api.invoke('defender_scan').catch((e) => ({ outcome: 'unavailable', detail: String(e) }));
  clearInterval(tick); V.state = 'result';
  if (S.tool === 'virus') drawVirus();
}


// Auto clean: the safe items you choose, cleaned on a schedule by Windows Task Scheduler.
const AUTO_CATS = ['user_temp', 'browser_cache', 'crash_dumps', 'empty_folders'];
const AU = { st: null, cfg: null, dirty: false, msg: '', running: false };
async function openAuto() {
  await flip(() => {
    el.card.classList.add('wide');
    cardHead('calendar-clock', '#9775FA', 'Auto clean', 'Cleans the safe items for you, on a schedule');
    el.cWhat.textContent = 'Pick what to clean and how often. It runs only while you’re signed in, needs no admin rights, and you can switch it off here any time.';
    el.cSkip.textContent = 'Close'; el.cGo.textContent = 'Save'; el.cGo.disabled = true;
  });
  AU.st = await api.invoke('schedule_get').catch(() => null);
  AU.cfg = AU.st ? JSON.parse(JSON.stringify(AU.st.config)) : { enabled: false, cats: ['user_temp', 'browser_cache', 'crash_dumps'], every: 'week', hour: 13 };
  AU.dirty = false; AU.msg = '';
  if (S.tool === 'auto') drawAuto();
}
function hourLabel(h) { const d = new Date(2026, 0, 1, h); return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
function drawAuto() {
  const st = AU.st, c = AU.cfg, avail = st ? st.available : false;
  const last = st?.last;
  const when = { day: 'every day', week: 'every Sunday', month: 'on the 1st of every month' }[c.every];
  el.cMethod.innerHTML = '';
  const b = document.createElement('div'); b.className = 'auto';
  b.innerHTML = `
    <button type="button" class="bigsw ${c.enabled ? 'on' : ''}" ${avail ? '' : 'disabled'}><span><b>Clean automatically</b><small>${c.enabled ? `On · ${when} at ${hourLabel(c.hour)}` : 'Off'}</small></span><i class="sw ${c.enabled ? 'on' : ''}"><i></i></i></button>
    <h4>What to clean</h4>
    <div class="alist">${AUTO_CATS.map((id) => `<button type="button" class="arow" data-c="${id}"><span class="ck ${c.cats.includes(id) ? 'on' : ''}">${icon('check', 13, 3)}</span><i class="dot" style="--c:${CATS[id].color}"></i><span class="nm"><b>${CATS[id].name}</b><small>${CATS[id].what}</small></span></button>`).join('')}</div>
    <p class="never">${icon('shield-check', 14, 2)}<span>Downloads, large files, installers, duplicates and the Recycle Bin are never cleaned automatically. Those always wait for you.</span></p>
    <h4>How often</h4>
    <div class="arow2"><div class="seg">${[['day', 'Every day'], ['week', 'Every week'], ['month', 'Every month']].map(([k, l]) => `<button type="button" data-e="${k}" class="${c.every === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label class="at">at <select>${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === c.hour ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}</select></label></div>
    <div class="lastrun"><span>${last ? `Last clean ${day(last.at)}, ${new Date(last.at * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · ${fmt(last.freed + last.recycled)} cleaned${last.how === 'now' ? ' (run by you)' : ''}` : 'It hasn’t run yet.'}${st && c.enabled && !AU.dirty && !st.task_present ? ' · The Windows schedule is missing, press Save to add it again.' : ''}</span>
      <button type="button" class="ghost runnow" ${AU.running || !c.cats.length ? 'disabled' : ''}>${icon('play', 14, 2)}${AU.running ? 'Cleaning…' : 'Run it now'}</button></div>
    ${avail ? '' : '<p class="never">The Microsoft Store version can’t add scheduled tasks. The version from the website can.</p>'}`;
  el.cBody.innerHTML = ''; el.cBody.appendChild(b);
  b.querySelector('.bigsw').onclick = () => { c.enabled = !c.enabled; AU.dirty = true; drawAuto(); };
  b.querySelectorAll('[data-c]').forEach((r) => r.onclick = () => { const id = r.dataset.c; c.cats = c.cats.includes(id) ? c.cats.filter((x) => x !== id) : [...c.cats, id]; AU.dirty = true; drawAuto(); });
  b.querySelectorAll('[data-e]').forEach((r) => r.onclick = () => { c.every = r.dataset.e; AU.dirty = true; drawAuto(); });
  b.querySelector('select').onchange = (e) => { c.hour = +e.target.value; AU.dirty = true; drawAuto(); };
  b.querySelector('.runnow').onclick = runAutoNow;
  el.cNote.textContent = AU.msg;
  el.cGo.disabled = !AU.dirty || !avail || (c.enabled && !c.cats.length);
  el.cGo.textContent = AU.dirty ? 'Save' : 'Saved';
}
async function saveAuto() {
  try { AU.st = await api.invoke('schedule_set', { config: AU.cfg }); AU.cfg = JSON.parse(JSON.stringify(AU.st.config)); AU.dirty = false; AU.msg = AU.cfg.enabled ? 'Saved. Windows will run it on time.' : 'Saved. Auto clean is off.'; }
  catch (e) { AU.msg = String(e); }
  if (S.tool === 'auto') drawAuto();
}
async function runAutoNow() {
  AU.running = true; drawAuto();
  const ids = AUTO_CATS.filter((id) => AU.cfg.cats.includes(id));
  const last = await api.invoke('schedule_run_now', { cats: ids }).catch((e) => { AU.msg = String(e); return null; });
  AU.running = false;
  if (last) { AU.st = { ...AU.st, last }; AU.msg = `Done: ${fmt(last.freed + last.recycled)} cleaned.`; celebrate(ids); }
  if (S.tool === 'auto') drawAuto();
}

// ---------- settings: start with Windows, desktop shortcut, taskbar pin ----------
const ST = { s: null, msg: '', busy: '', welcome: false };
async function openSettings() {
  await flip(() => {
    cardHead('settings', '#ADB5BD', ST.welcome ? 'Make it one click away' : 'Settings', ST.welcome ? 'Two quick choices' : 'How Spare Room opens');
    el.cWhat.textContent = ST.welcome ? 'Keep Spare Room close at hand. You can change these any time from the gear at the top.' : 'Keep Spare Room close at hand.';
    el.cSkip.hidden = true; el.cGo.textContent = 'Done';
  });
  ST.s = await api.invoke('settings_get').catch(() => null); ST.msg = '';
  if (S.tool === 'settings') drawSettings();
}
function drawSettings() {
  const s = ST.s || { available: false }, av = s.available;
  const row = (k, ic, title, on, onText) => `<button type="button" class="bigsw ${on ? 'on' : ''}" data-k="${k}" ${av && !ST.busy ? '' : 'disabled'}><span class="lead">${icon(ic, 20, 1.8)}</span><span><b>${title}</b><small>${ST.busy === k ? 'One moment…' : on ? onText : 'Off'}</small></span><i class="sw ${on ? 'on' : ''}"><i></i></i></button>`;
  const b = document.createElement('div'); b.className = 'auto settings';
  b.innerHTML = row('startup', 'power', 'Start Spare Room with Windows', s.run_at_startup, 'On · it opens in the taskbar each time you sign in')
    + row('desktop', 'monitor-up', 'Desktop shortcut', s.desktop_shortcut, 'On · Spare Room is on your desktop')
    + `<div class="pinhow"><span class="lead">${icon('pin', 20, 1.8)}</span><span><b>Pin to the taskbar</b><small>Windows keeps this one for you to do: while Spare Room is open, right-click its icon in the taskbar, then choose <em>Pin to taskbar</em>.</small></span></div>`
    + (av ? '' : '<p class="never">The Microsoft Store version can’t change these. Windows manages them for Store apps.</p>');
  el.cBody.innerHTML = ''; el.cBody.appendChild(b);
  b.querySelectorAll('[data-k]').forEach((r) => r.onclick = async () => {
    const k = r.dataset.k, on = !(k === 'startup' ? s.run_at_startup : s.desktop_shortcut);
    ST.busy = k; drawSettings();
    try { ST.s = await api.invoke('settings_set', { what: k, on }); ST.msg = ''; } catch (e) { ST.msg = 'Windows said no: ' + e; }
    ST.busy = ''; if (S.tool === 'settings') drawSettings();
  });
  el.cNote.textContent = ST.msg;
}

// ---------- buttons ----------
el.cSkip.onclick = () => {
  if (stripResolve) return endStrip(false);
  if (cardMode !== 'pick') { closeCard(); render(); return; }
  S.qi++; nextCard();
};
el.cGo.onclick = async () => {
  if (stripResolve) return endStrip(true);
  if (cardMode === 'review') { closeCard(); render(); return; }
  if (cardMode === 'apps') { if (S.info?.packaged) api.invoke('open_windows_page', { uri: 'ms-settings:appsfeatures' }); else uninstallQueue(); return; }
  if (cardMode === 'startup') { api.invoke('open_windows_page', { uri: 'ms-settings:startupapps' }); return; }
  if (cardMode === 'auto') { saveAuto(); return; }
  if (cardMode === 'settings') { closeCard(); render(); return; }
  if (cardMode === 'virus') { if (V.state === 'result' && V.res?.outcome !== 'clean') api.invoke('open_windows_page', { uri: 'windowsdefender:' }); else runVirus(); return; }
  const c = cat(S.queue[S.qi]);
  const paths = c.method === 'empty_bin' ? [] : [...(S.ticks.get(c.id) || [])];
  const bytes = c.method === 'empty_bin' ? c.size : tickedBytes(c);
  closeCard();
  const before = S.totals.recycled;
  await clean([{ category: c.id, paths, bytes }], [c.id], bytes);
  if (c.method === 'empty_bin') { S.totals.cleaned -= Math.min(before, S.totals.cleaned); S.totals.recycled = 0; S.cleaned.add(c.id); } // already counted when they were moved
  else if (paths.length === c.items.length) S.cleaned.add(c.id);
  else { // keep the unticked ones for next time
    c.items = c.items.filter((i) => !paths.includes(i.path)); c.size = c.items.reduce((a, i) => a + i.size, 0); c.count = c.items.length;
  }
  await wait(600);
  S.qi++; nextCard();
};
async function relaunch() { const ok = await api.invoke('relaunch_admin'); if (!ok) el.sub.textContent = 'Admin restart was cancelled'; }
el.admin.onclick = () => { if (!S.info?.is_admin) relaunch(); };
el.alt.onclick = async () => {
  if (S.phase === 'scanning') { api.invoke('scan_skip'); el.alt.hidden = true; return; }
  if (S.phase === 'safe') return openReview();
  if (S.phase === 'done' && S.bin?.count > 0) { // empty the bin from the Done screen
    const c = cat('recycle_bin'), before = S.totals.recycled, size = S.bin.size;
    if (c) { c.size = size; c.count = S.bin.count; }
    el.alt.hidden = true;
    await clean([{ category: 'recycle_bin', paths: [], bytes: size }], ['recycle_bin'], size);
    S.totals.cleaned -= Math.min(before, S.totals.cleaned); S.totals.recycled = 0; S.cleaned.add('recycle_bin');
    setPhase('done'); celebrate(['recycle_bin'], true);
  }
};
el.go.onclick = () => {
  if (S.phase === 'scanning') { S.stopping = true; api.invoke('scan_stop'); render(); return; }
  if (S.tool) closeCard();
  if (S.phase === 'idle' || S.phase === 'done') scan();
  else if (S.phase === 'found') toSafe();
  else if (S.phase === 'safe') (safeBytes() ? cleanSafe() : toPicks());
};
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cardMode !== 'pick') { closeCard(); render(); } });

window.__jar = () => stage.jar(); // used by the layout tests
(async () => {
  S.info = await api.invoke('system_info'); buildOrbs(); render(); requestAnimationFrame(() => requestAnimationFrame(placeStage));
  // First time only: offer the desktop shortcut and starting with Windows.
  const st = await api.invoke('settings_get').catch(() => null);
  if (st?.first_run && st.available && !S.tool) { ST.welcome = true; S.tool = 'settings'; cardMode = 'settings'; render(); openSettings(); }
})();
