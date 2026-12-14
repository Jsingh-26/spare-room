// Spare Room UI. Talks only to its own Rust backend through Tauri's local IPC.
import { createStage } from './scene.js';
import { icon } from './icons.js';
import { mockApi } from './mock.js';

const T = window.__TAURI__;
const api = T
  ? { invoke: T.core.invoke, listen: T.event.listen }
  : mockApi(); // preview in a plain browser with sample data

const CATS = {
  user_temp:      { name: 'Temp files',        icon: 'file-clock',  what: 'Leftovers that apps forgot to remove. Only files older than a day.' },
  browser_cache:  { name: 'Browser cache',     icon: 'globe',       what: 'Saved copies of web pages from Chrome, Edge, Brave and Firefox. Your logins, history and bookmarks stay. Close your browsers first for the best result.' },
  crash_dumps:    { name: 'Crash reports',     icon: 'bug',         what: 'Memory dumps and error reports saved when apps crashed.' },
  old_downloads:  { name: 'Old downloads',     icon: 'download',    what: 'Files in Downloads that haven\u2019t changed in 90 days. Tick the ones you don\u2019t need.' },
  old_installers: { name: 'Installers',        icon: 'package',     what: 'Setup files (.exe, .msi) in Downloads older than two weeks. The apps stay installed.' },
  duplicates:     { name: 'Duplicates',        icon: 'copy',        what: 'Exact copies of the same file in your folders. The oldest copy is kept; these are the extras.' },
  large_files:    { name: 'Large files',       icon: 'file-box',    what: 'Files over 1 GB in your user folder. Review only: tick a file only if you\u2019re sure.' },
  empty_folders:  { name: 'Empty folders',     icon: 'folder-x',    what: 'Folders with nothing in them, in Downloads, Documents and Desktop.' },
  recycle_bin:    { name: 'Recycle Bin',       icon: 'trash-2',     what: 'Empties the Recycle Bin for good. Files cleaned in this run are not in it yet, so they stay restorable.' },
  windows_temp:   { name: 'Windows temp',      icon: 'monitor-cog', what: 'Windows\u2019 own temporary files (C:\\Windows\\Temp), older than a day.' },
  update_cache:   { name: 'Update downloads',  icon: 'refresh-cw',  what: 'Windows Update files that are already installed. Windows downloads them again if it needs them.' },
};
const SAFE = ['user_temp', 'browser_cache', 'crash_dumps', 'windows_temp', 'update_cache'];
const METHOD = {
  recycle: ['rotate-ccw', 'Moves to the Recycle Bin, so you can restore it'],
  delete: ['refresh-cw', 'Deleted for good. Rebuilds itself when needed'],
  empty_bin: ['trash-2', 'Deleted for good'],
};

const $ = (id) => document.getElementById(id);
const els = { big: $('big'), sub: $('sub'), readout: $('readout'), go: $('go'), safe: $('safe'), admin: $('admin'), chips: $('chips'), tip: $('tip'),
  drawer: $('drawer'), dIcon: $('d-icon'), dName: $('d-name'), dSize: $('d-size'), dWhat: $('d-what'), dMethod: $('d-method'), dBar: $('d-bar'), dList: $('d-list'), dClose: $('d-close'),
  sheet: $('sheet'), sTitle: $('s-title'), sRows: $('s-rows'), sOk: $('s-ok'), sCancel: $('s-cancel') };

const fmt = (b) => {
  if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB';
  if (b >= 1e3) return (b / 1e3).toFixed(0) + ' KB';
  return b + ' B';
};
const base = (p) => p.split(/[\\/]/).pop();
const dir = (p) => p.slice(0, p.length - base(p).length - 1);
const ago = (s) => { if (!s) return ''; const d = (Date.now() / 1000 - s) / 86400; return d < 60 ? `${Math.round(d)} days ago` : d < 730 ? `${Math.round(d / 30)} months ago` : `${Math.round(d / 365)} years ago`; };

const state = {
  phase: 'idle', info: null, cats: [], picked: new Map(), // id -> Set(paths) for review, true for whole-category
  open: null, report: null,
};

const stage = createStage($('stage'));

// ---------- selection maths ----------
function catById(id) { return state.cats.find((c) => c.id === id); }
function locked(c) { return c.needs_admin && !state.info?.is_admin; }
function selectedBytes() {
  let sum = 0; const seen = new Set();
  for (const c of state.cats) {
    const p = state.picked.get(c.id); if (!p) continue;
    if (c.review) { for (const it of c.items) if (p.has(it.path) && !seen.has(it.path)) { seen.add(it.path); sum += it.size; } }
    else sum += c.size;
  }
  return sum;
}
function foundBytes() { return state.cats.filter((c) => !locked(c)).reduce((a, c) => a + c.size, 0); }
function chipState(c) {
  const p = state.picked.get(c.id);
  if (!p) return '';
  if (!c.review) return 'on';
  return p.size === 0 ? '' : p.size === c.items.length ? 'on' : 'part';
}

// ---------- readout + stage levels ----------
function levels() {
  const d = state.info?.drive; if (!d || !d.total) return;
  const used = (d.total - d.free) / d.total;
  const min = (x) => (x > 0 ? Math.max(x, 0.015) : 0);
  const f = min(foundBytes() / d.total), s = Math.min(f, min(selectedBytes() / d.total));
  stage.setLevels(used, state.phase === 'idle' ? 0 : f, state.phase === 'idle' ? 0 : s);
}
function render() {
  const d = state.info?.drive;
  const r = els.readout; r.className = 'readout';
  els.safe.hidden = state.phase !== 'results';
  els.go.disabled = false;
  if (state.phase === 'idle') {
    els.big.textContent = d ? fmt(d.free) : '–';
    els.sub.textContent = d ? `free on ${d.letter}` : '';
    els.go.textContent = 'Scan';
  } else if (state.phase === 'scanning') {
    r.classList.add('hot');
    els.big.textContent = fmt(foundBytes());
    els.sub.textContent = 'looking\u2026';
    els.go.textContent = 'Scanning';
    els.go.disabled = true;
  } else if (state.phase === 'results') {
    const sel = selectedBytes();
    r.classList.add('hot');
    if (!sel) r.classList.remove('hot');
    els.big.textContent = fmt(sel || foundBytes());
    els.sub.textContent = sel ? `selected of ${fmt(foundBytes())} found` : 'found \u00b7 tap a circle to choose';
    els.go.textContent = sel ? `Clean ${fmt(sel)}` : 'Clean';
    els.go.disabled = sel === 0;
  } else if (state.phase === 'cleaning') {
    r.classList.add('hot');
    els.sub.textContent = 'cleaning\u2026';
    els.go.textContent = 'Cleaning'; els.go.disabled = true;
  } else if (state.phase === 'done') {
    const rep = state.report;
    r.classList.add('ok');
    els.big.textContent = '+' + fmt(rep.freed + rep.recycled);
    const bits = [];
    if (rep.recycled) bits.push(`${fmt(rep.recycled)} of it waits in the Recycle Bin`);
    if (rep.skipped) bits.push(`${rep.skipped} in use, skipped`);
    els.sub.textContent = bits.length ? bits.join(' \u00b7 ') : 'space back';
    els.go.textContent = 'Scan again';
  }
  document.querySelectorAll('.chip').forEach((el) => {
    const c = catById(el.dataset.id); if (!c) return;
    el.classList.remove('on', 'part');
    const s = chipState(c); if (s) el.classList.add(s);
    el.classList.toggle('lock', locked(c));
    el.classList.toggle('empty', c.size === 0 && c.count === 0);
    el.querySelector('.gb').textContent = c.size ? fmt(c.size) : '0';
  });
  renderAdmin();
  levels();
}
function renderAdmin() {
  const a = state.info?.is_admin;
  els.admin.classList.toggle('on', !!a);
  els.admin.innerHTML = icon(a ? 'shield-check' : 'shield', 15, 2) + (a ? 'Admin' : 'Run as admin');
  els.admin.title = a ? 'Running as administrator' : 'Restart with admin rights to clean Windows files too';
}

// ---------- chips orbiting the drive ----------
const chipEls = new Map();
function addChip(c) {
  if (chipEls.has(c.id)) return;
  const meta = CATS[c.id]; if (!meta) return;
  const el = document.createElement('button');
  el.className = 'chip'; el.type = 'button'; el.dataset.id = c.id; el.setAttribute('role', 'listitem');
  el.setAttribute('aria-label', meta.name);
  el.innerHTML = icon(meta.icon, 26, 1.6) + '<span class="gb"></span>';
  el.addEventListener('click', () => openDrawer(c.id));
  el.addEventListener('mouseenter', () => { hover = c.id; showTip(el, meta.name); });
  el.addEventListener('mouseleave', () => { hover = null; hideTip(); });
  els.chips.appendChild(el);
  chipEls.set(c.id, { el, born: stage.time(), flyT: -1 });
}
let hover = null, spin = 0;
const ORDER = Object.keys(CATS);
stage.onFrame = (dt) => {
  if (!hover && !state.open) spin += dt * 0.12;
  const n = ORDER.length, top = stage.topY();
  for (const [id, ch] of chipEls) {
    const i = ORDER.indexOf(id);
    const ang = spin + (i / n) * Math.PI * 2;
    const age = Math.min(1, (stage.time() - ch.born) / 0.7);
    const k = 1 + 2.70158 * Math.pow(age - 1, 3) + 1.70158 * Math.pow(age - 1, 2); // back-out
    const rr = 6.6 - 3.0 * k;
    let x = Math.cos(ang) * rr, y = 1.55 + Math.sin(ang * 3 + i * 0.7) * 0.42, z = Math.sin(ang) * rr * 0.75;
    let s = 1;
    if (ch.flyT >= 0) {
      ch.flyT += dt; const f = Math.min(1, ch.flyT / 0.9); const e = f * f * (3 - 2 * f);
      x *= 1 - e; z *= 1 - e; y = y + (top + 0.1 - y) * e; s = 1 - 0.95 * e;
    }
    const p = stage.project(x, y, z);
    const depth = Math.min(1, Math.max(0, (z + 2.7) / 5.4)); // 0 back .. 1 front
    const sc = (0.72 + 0.38 * depth) * s * Math.max(0.01, k);
    ch.el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${sc})`;
    ch.el.style.zIndex = String(Math.round(depth * 100));
    // Hide chips while they pass behind the glass drive.
    const behind = z < 0 ? Math.max(0, Math.min(1, (1.75 - Math.abs(x)) / 0.5)) : 0;
    ch.el.style.opacity = String((0.45 + 0.55 * depth) * (1 - 0.9 * behind) * (ch.flyT >= 0 ? 1 - Math.min(1, ch.flyT / 0.9) : 1));
    ch.el.style.pointerEvents = behind > 0.5 ? 'none' : 'auto';
  }
};

// ---------- tooltip ----------
function showTip(el, text) { const r = el.getBoundingClientRect(); els.tip.textContent = text; els.tip.style.left = r.left + r.width / 2 + 'px'; els.tip.style.top = r.top + 'px'; els.tip.classList.add('show'); }
function hideTip() { els.tip.classList.remove('show'); }

// ---------- drawer ----------
function openDrawer(id) {
  const c = catById(id), meta = CATS[id]; if (!c || state.phase !== 'results') return;
  state.open = id; hideTip();
  els.dIcon.innerHTML = icon(meta.icon, 22, 1.7);
  els.dName.textContent = meta.name;
  els.dSize.textContent = c.size || c.count ? `${fmt(c.size)} \u00b7 ${c.count.toLocaleString()} ${c.id === 'empty_folders' ? 'folders' : 'items'}` : 'Nothing found';
  els.dWhat.textContent = meta.what;
  const [mi, mt] = METHOD[c.method];
  els.dMethod.innerHTML = icon(mi, 15, 2) + `<span>${mt}</span>`;
  els.dBar.innerHTML = ''; els.dList.innerHTML = '';
  if (locked(c)) {
    els.dBar.innerHTML = `<div class="lockbox">Windows only lets this be cleaned with admin rights.<button class="primary" type="button" id="relaunch">Restart as admin</button></div>`;
    $('relaunch').onclick = relaunch;
  } else if (c.review) {
    const p = state.picked.get(id) || new Set(); state.picked.set(id, p);
    els.dBar.innerHTML = `<button class="ghost" type="button" data-a="all">Tick all</button><button class="ghost" type="button" data-a="none">Untick all</button>`;
    els.dBar.querySelector('[data-a=all]').onclick = () => { c.items.forEach((it) => p.add(it.path)); openDrawer(id); render(); };
    els.dBar.querySelector('[data-a=none]').onclick = () => { p.clear(); openDrawer(id); render(); };
    const frag = document.createDocumentFragment();
    for (const it of c.items) {
      const li = document.createElement('li'); const on = p.has(it.path);
      li.innerHTML = `<span class="ck ${on ? 'on' : ''}">${icon('check', 13, 3)}</span><span class="nm"><b></b><small></small></span><span class="sz"></span><button class="open" type="button" title="Show in File Explorer">${icon('folder-open', 16, 1.8)}</button>`;
      li.querySelector('b').textContent = base(it.path);
      li.querySelector('small').textContent = it.note ? `copy of ${it.note}` : `${dir(it.path)}${it.modified ? ' \u00b7 ' + ago(it.modified) : ''}`;
      li.querySelector('.sz').textContent = c.id === 'empty_folders' ? '' : fmt(it.size);
      li.querySelector('.open').onclick = (e) => { e.stopPropagation(); api.invoke('show_in_explorer', { path: it.path }); };
      li.onclick = () => { if (p.has(it.path)) p.delete(it.path); else p.add(it.path); li.querySelector('.ck').classList.toggle('on'); render(); };
      frag.appendChild(li);
    }
    els.dList.appendChild(frag);
    if (c.truncated) els.dList.insertAdjacentHTML('beforeend', `<li class="d-more">Showing the ${c.items.length.toLocaleString()} biggest.</li>`);
  } else {
    const on = !!state.picked.get(id);
    const label = c.method === 'empty_bin' ? 'Empty it' : 'Include';
    els.dBar.innerHTML = `<button class="toggle" type="button" aria-pressed="${on}"><span class="sw"></span>${label}</button>`;
    els.dBar.firstChild.onclick = () => { if (state.picked.get(id)) state.picked.delete(id); else if (c.size || c.count) state.picked.set(id, true); openDrawer(id); render(); };
    for (const it of c.items.slice(0, 30)) {
      const li = document.createElement('li'); li.className = 'static';
      li.innerHTML = `<span class="nm"><b></b><small></small></span><span class="sz"></span>`;
      li.querySelector('b').textContent = base(it.path); li.querySelector('small').textContent = dir(it.path); li.querySelector('.sz').textContent = fmt(it.size);
      els.dList.appendChild(li);
    }
    if (c.count > c.items.length && c.items.length) els.dList.insertAdjacentHTML('beforeend', `<li class="d-more">and ${(c.count - c.items.length).toLocaleString()} more</li>`);
  }
  els.drawer.classList.add('open'); els.drawer.setAttribute('aria-hidden', 'false'); document.body.classList.add('drawer-open');
}
function closeDrawer() { document.body.classList.remove('drawer-open'); state.open = null; els.drawer.classList.remove('open'); els.drawer.setAttribute('aria-hidden', 'true'); }
els.dClose.innerHTML = icon('x', 18, 2);
els.dClose.onclick = closeDrawer;

// ---------- actions ----------
async function relaunch() {
  const ok = await api.invoke('relaunch_admin');
  if (!ok) { els.sub.textContent = 'Admin restart was cancelled'; }
}
els.admin.onclick = () => { if (!state.info?.is_admin) relaunch(); };

els.safe.innerHTML = icon('sparkles', 20, 1.8);
els.safe.title = 'Tick the safe ones (temp files and caches)';
els.safe.onclick = () => { for (const id of SAFE) { const c = catById(id); if (c && !locked(c) && c.size > 0) state.picked.set(id, true); } render(); if (state.open) openDrawer(state.open); };
els.safe.addEventListener('mouseenter', () => showTip(els.safe, 'Tick temp files and caches'));
els.safe.addEventListener('mouseleave', hideTip);

async function startScan() {
  closeDrawer();
  state.phase = 'scanning'; state.cats = []; state.picked.clear(); state.report = null;
  for (const { el } of chipEls.values()) el.remove(); chipEls.clear();
  stage.setScanning(true); render();
  const un = await api.listen('scan-progress', (e) => { const c = e.payload; if (!catById(c.id)) { state.cats.push(c); addChip(c); render(); } });
  try {
    const cats = await api.invoke('scan');
    state.cats = cats; cats.forEach(addChip);
    state.info = await api.invoke('system_info');
  } catch (err) {
    els.sub.textContent = 'Scan failed: ' + err;
  }
  un && un(); stage.setScanning(false);
  state.phase = 'results'; render();
}

function confirmClean() {
  const rows = { recycle: 0, delete: 0, empty_bin: 0 }; const n = { recycle: 0, delete: 0, empty_bin: 0 };
  const seen = new Set();
  for (const c of state.cats) {
    const p = state.picked.get(c.id); if (!p || locked(c)) continue;
    if (c.review) { for (const it of c.items) if (p.has(it.path) && !seen.has(it.path)) { seen.add(it.path); rows.recycle += it.size; n.recycle++; } }
    else { rows[c.method] += c.size; n[c.method] += c.count; }
  }
  els.sTitle.textContent = `Clean ${fmt(selectedBytes())}?`;
  const line = (ic, text, val) => `<li>${icon(ic, 18, 1.8)}<span>${text}</span><b>${val}</b></li>`;
  els.sRows.innerHTML =
    (n.recycle ? line('rotate-ccw', `${n.recycle.toLocaleString()} files to the Recycle Bin`, fmt(rows.recycle)) : '') +
    (n.delete ? line('refresh-cw', 'Temp and cache files, deleted for good', fmt(rows.delete)) : '') +
    (rows.empty_bin || n.empty_bin ? line('trash-2', 'Recycle Bin emptied', fmt(rows.empty_bin)) : '');
  els.sheet.classList.add('open'); els.sheet.setAttribute('aria-hidden', 'false'); els.sOk.focus();
}
function closeSheet() { els.sheet.classList.remove('open'); els.sheet.setAttribute('aria-hidden', 'true'); }
els.sCancel.onclick = closeSheet;
els.sheet.addEventListener('click', (e) => { if (e.target === els.sheet) closeSheet(); });

els.sOk.onclick = async () => {
  closeSheet(); closeDrawer();
  const picks = [];
  for (const c of state.cats) {
    const p = state.picked.get(c.id); if (!p || locked(c)) continue;
    picks.push({ category: c.id, paths: c.review ? [...p] : [] });
    const ch = chipEls.get(c.id); if (ch && chipState(c) === 'on') ch.flyT = 0;
  }
  state.phase = 'cleaning'; render();
  const un = await api.listen('clean-progress', (e) => { const [d, t] = e.payload; els.sub.textContent = t ? `cleaning\u2026 ${Math.round(100 * d / t)}%` : 'cleaning\u2026'; });
  try {
    state.report = await api.invoke('clean', { picks });
  } catch (err) { state.report = { freed: 0, recycled: 0, deleted: 0, emptied: 0, skipped: 0 }; els.sub.textContent = 'Clean failed: ' + err; }
  un && un();
  state.info = await api.invoke('system_info');
  stage.burst();
  state.cats = []; state.picked.clear();
  for (const { el } of chipEls.values()) el.remove(); chipEls.clear();
  state.phase = 'done'; render();
};

els.go.onclick = () => {
  if (state.phase === 'idle' || state.phase === 'done') startScan();
  else if (state.phase === 'results' && selectedBytes() > 0) confirmClean();
};
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (els.sheet.classList.contains('open')) closeSheet(); else closeDrawer(); } });

// App icon (drawn locally) and first paint.
(async () => {
  state.info = await api.invoke('system_info');
  render();
})();
