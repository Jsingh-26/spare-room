// Spare Room UI: a guided flow on one 3D stage.
//   Scan  ->  Scan complete  ->  Safe clean (pre-ticked, one button)  ->  Your picks (one card at a time)  ->  Done
// It talks only to its own Rust backend through Tauri's local IPC.
import { createStage } from './scene.js';
import { icon } from './icons.js';
import { mockApi } from './mock.js';

const T = window.__TAURI__;
const api = T ? { invoke: T.core.invoke, listen: T.event.listen } : mockApi(); // plain browser: sample data

// group 'safe' is ticked for you after the scan; group 'pick' is yours to decide, nothing ticked.
const CATS = {
  user_temp:      { group: 'safe', name: 'Temp files',       icon: 'file-clock',  what: 'Leftovers that apps forgot to remove.' },
  browser_cache:  { group: 'safe', name: 'Browser cache',    icon: 'globe',       what: 'Saved copies of web pages. Logins, history and bookmarks stay.' },
  crash_dumps:    { group: 'safe', name: 'Crash reports',    icon: 'bug',         what: 'Reports saved when apps crashed.' },
  duplicates:     { group: 'safe', name: 'Duplicate copies', icon: 'copy',        what: 'Extra copies of the same file. One copy of each is always kept.' },
  empty_folders:  { group: 'safe', name: 'Empty folders',    icon: 'folder-x',    what: 'Folders with nothing in them.' },
  windows_temp:   { group: 'safe', name: 'Windows temp',     icon: 'monitor-cog', what: 'Windows’ own temporary files.' },
  update_cache:   { group: 'safe', name: 'Update downloads', icon: 'refresh-cw',  what: 'Windows Update files that are already installed.' },
  old_downloads:  { group: 'pick', name: 'Old downloads',    icon: 'download',    what: 'Files in Downloads that haven’t changed in 90 days. Tick the ones you don’t need.' },
  large_files:    { group: 'pick', name: 'Large files',      icon: 'file-box',    what: 'Files over 1 GB in your folders. Tick only what you’re sure about.' },
  old_installers: { group: 'pick', name: 'Old installers',   icon: 'package',     what: 'Setup files (.exe, .msi) in Downloads. The apps stay installed.' },
  recycle_bin:    { group: 'pick', name: 'Recycle Bin',      icon: 'trash-2',     what: 'Empty it to get this space back.' },
};
const ORDER = Object.keys(CATS);
// The Recycle Bin comes first, so anything moved there later in this run can still be restored.
const PICK_ORDER = ['recycle_bin', 'old_downloads', 'large_files', 'old_installers'];
const METHOD = {
  recycle: ['rotate-ccw', 'Goes to the Recycle Bin, so you can restore it'],
  delete: ['refresh-cw', 'Deleted for good. It rebuilds itself when needed'],
  empty_bin: ['trash-2', 'Deleted for good'],
};

const $ = (id) => document.getElementById(id);
const el = {
  body: document.body, steps: $('steps'), admin: $('admin'), chips: $('chips'), tip: $('tip'), badge: $('badge'),
  head: $('headline'), kicker: $('kicker'), big: $('big'), sub: $('sub'), go: $('go'), alt: $('alt'),
  wrap: $('cardwrap'), card: $('card'), cIcon: $('c-icon'), cName: $('c-name'), cSize: $('c-size'), cStep: $('c-step'),
  cWhat: $('c-what'), cMethod: $('c-method'), cBar: $('c-bar'), cList: $('c-list'), cSkip: $('c-skip'), cGo: $('c-go'),
};

const fmt = (b) => {
  if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB';
  if (b >= 1e3) return (b / 1e3).toFixed(0) + ' KB';
  return b + ' B';
};
const base = (p) => p.split(/[\\/]/).pop();
const dir = (p) => p.slice(0, Math.max(0, p.length - base(p).length - 1));
const ago = (s) => { if (!s) return ''; const d = (Date.now() / 1000 - s) / 86400; return d < 60 ? `${Math.round(d)} days ago` : d < 730 ? `${Math.round(d / 30)} months ago` : `${Math.round(d / 365)} years ago`; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const S = {
  phase: 'idle', info: null, cats: [], cleaned: new Set(),
  safeOn: new Set(),          // safe categories ticked
  ticks: new Map(),           // pick category -> Set(paths) ticked on its card
  queue: [], qi: 0,           // pick cards
  totals: { cleaned: 0, recycled: 0, skipped: 0 },
  scanning: '',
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

// ---------- chips: orbit while scanning, then settle into the plan ----------
const chips = new Map();
let spin = 0, spinSpeed = 0, hover = null;
function addChip(c) {
  if (chips.has(c.id) || !CATS[c.id]) return;
  const m = CATS[c.id];
  const b = document.createElement('div');
  b.className = 'chip'; b.dataset.id = c.id;
  b.innerHTML = icon(m.icon, 26, 1.6) + '<span class="gb"></span>';
  b.addEventListener('mouseenter', () => { hover = c.id; showTip(b, m.name); });
  b.addEventListener('mouseleave', () => { hover = null; hideTip(); });
  b.addEventListener('click', () => chipClick(c.id));
  el.chips.appendChild(b);
  const i = ORDER.indexOf(c.id), a = (i / ORDER.length) * Math.PI * 2 + spin;
  chips.set(c.id, { el: b, pos: [Math.cos(a) * 7, 1.5, Math.sin(a) * 7], fly: -1 });
}
function clearChips() { for (const ch of chips.values()) ch.el.remove(); chips.clear(); }
function slot(id) {
  const g = CATS[id].group, i = ORDER.indexOf(id);
  if (S.phase === 'idle' || S.phase === 'scanning' || S.phase === 'found') {
    const a = spin + (i / ORDER.length) * Math.PI * 2;
    return [Math.cos(a) * 3.3, 1.5 + Math.sin(a * 3 + i * 0.7) * 0.35, Math.sin(a) * 3.0];
  }
  const list = (g === 'safe' ? safeCats().map((c) => c.id) : PICK_ORDER.filter((p) => has(cat(p)) && !S.cleaned.has(p)));
  const k = Math.max(0, list.indexOf(id)), n = Math.max(1, list.length);
  if (S.phase === 'picks' && id === S.queue[S.qi]) return [2.7, 2.1, 0.8];
  if (g === 'safe') { // a half ring on the floor in front of the drive
    const a = Math.PI * (0.16 + 0.68 * (n === 1 ? 0.5 : k / (n - 1)));
    return [-Math.cos(a) * 4.6, 0.35, Math.sin(a) * 2.1];
  }
  const a = Math.PI * (1.2 + 0.6 * (n === 1 ? 0.5 : k / (n - 1))); // picks wait behind, up high
  return [-Math.cos(a) * 3.0, 2.9, Math.sin(a) * 2.2];
}
stage.onFrame = (dt) => {
  const want = S.phase === 'scanning' ? 0.9 : 0;
  spinSpeed += (want - spinSpeed) * Math.min(1, dt * (want ? 2 : 2.6));
  if (!hover) spin += dt * spinSpeed;
  const top = stage.topY();
  for (const [id, ch] of chips) {
    const t = slot(id);
    const k = 1 - Math.exp(-dt * (S.phase === 'scanning' ? 9 : 4.5));
    for (let j = 0; j < 3; j++) ch.pos[j] += (t[j] - ch.pos[j]) * k;
    let [x, y, z] = ch.pos, s = 1, fade = 1;
    if (ch.fly >= 0) {
      ch.fly += dt; const f = Math.min(1, ch.fly / 0.9), e = f * f * (3 - 2 * f);
      x *= 1 - e; z *= 1 - e; y += (top + 0.1 - y) * e; s = 1 - 0.95 * e; fade = 1 - f;
      if (f >= 1) { ch.el.remove(); chips.delete(id); continue; }
    }
    const p = stage.project(x, y, z);
    const depth = Math.min(1, Math.max(0, (z + 3) / 6));
    const behind = z < 0 ? Math.max(0, Math.min(1, (1.75 - Math.abs(x)) / 0.5)) * (y < 3.3 ? 1 : 0) : 0;
    const dim = S.phase === 'safe' && CATS[id].group === 'pick' ? 0.45 : S.phase === 'picks' && id !== S.queue[S.qi] && CATS[id].group === 'pick' ? 0.5 : 1;
    ch.el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${(0.72 + 0.38 * depth) * s})`;
    ch.el.style.zIndex = String(Math.round(depth * 100));
    ch.el.style.opacity = String((0.5 + 0.5 * depth) * (1 - 0.9 * behind) * dim * fade);
  }
};
function paintChips() {
  for (const [id, ch] of chips) {
    const c = cat(id); if (!c) continue;
    ch.el.querySelector('.gb').textContent = c.size ? fmt(c.size) : (c.count ? String(c.count) : '0');
    ch.el.classList.toggle('lock', locked(c));
    const g = CATS[id].group;
    ch.el.classList.toggle('on', (S.phase === 'safe' && g === 'safe' && S.safeOn.has(id) && !locked(c)) || (S.phase === 'picks' && g === 'pick' && tickedBytes(c) > 0));
    ch.el.classList.toggle('focus', S.phase === 'picks' && id === S.queue[S.qi] && !tickedBytes(c));
  }
}
function chipClick(id) {
  const g = CATS[id].group;
  if (S.phase === 'safe' && g === 'safe') { openReview(); }
  else if (S.phase === 'picks' && g === 'pick' && S.queue.includes(id)) { S.qi = S.queue.indexOf(id); showCard(); }
}
function showTip(b, text) { const r = b.getBoundingClientRect(); el.tip.textContent = text; el.tip.style.left = r.left + r.width / 2 + 'px'; el.tip.style.top = r.top + 'px'; el.tip.classList.add('show'); }
function hideTip() { el.tip.classList.remove('show'); }

// ---------- one function draws each phase ----------
function setPhase(p) { S.phase = p; el.body.dataset.phase = p; render(); }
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
  el.alt.hidden = true; el.go.hidden = false; el.go.disabled = false; el.go.classList.remove('mint');
  if (S.phase === 'idle') {
    head(d ? `Drive ${d.letter}` : '', d ? fmt(d.free) : '–', 'free');
    el.go.textContent = 'Scan';
  } else if (S.phase === 'scanning') {
    head('Scanning', fmt(foundBytes()), S.scanning ? `${S.scanning}…` : 'Looking…', 'hot');
  } else if (S.phase === 'found') {
    head('Scan complete', fmt(foundBytes()), 'found on your PC', 'ok');
    el.go.textContent = 'Next';
  } else if (S.phase === 'safe') {
    const b = safeBytes(), lk = lockedBytes();
    head('Safe to clean', fmt(b), b ? 'Temp files, caches and extra copies. Nothing you need.' + (lk ? ` ${fmt(lk)} more with admin.` : '') : 'Nothing here needs cleaning.', 'hot');
    el.go.textContent = b ? `Clean ${fmt(b)}` : 'Next'; el.go.classList.add('mint');
    el.alt.hidden = !b; el.alt.textContent = 'Review';
  } else if (S.phase === 'cleaning') {
    head('Cleaning', el.big.textContent, '', 'hot');
  } else if (S.phase === 'freed') {
    head('Cleaned', '+' + fmt(S.totals.cleaned), S.queue.length ? 'Next: a few things only you can decide' : '', 'ok');
    el.go.hidden = true;
  } else if (S.phase === 'picks') {
    head('Your picks', '+' + fmt(S.totals.cleaned), 'cleaned so far', S.totals.cleaned ? 'ok' : '');
    el.go.hidden = true;
  } else if (S.phase === 'done') {
    const notes = [];
    if (S.totals.recycled) notes.push(`${fmt(S.totals.recycled)} waits in the Recycle Bin`);
    if (S.totals.skipped) notes.push(`${S.totals.skipped} in use, skipped`);
    head('All done', '+' + fmt(S.totals.cleaned), notes.join(' · ') || 'space back', 'ok');
    el.go.textContent = 'Scan again';
  }
  renderAdmin(); paintChips(); levels();
}
function renderAdmin() {
  el.admin.hidden = !!S.info?.packaged;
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
  closeCard(); clearChips(); el.badge.classList.remove('show');
  Object.assign(S, { inPicks: false, cats: [], cleaned: new Set(), safeOn: new Set(), ticks: new Map(), queue: [], qi: 0, totals: { cleaned: 0, recycled: 0, skipped: 0 }, scanning: '' });
  setPhase('scanning'); stage.setScanning(true);
  const un = await api.listen('scan-progress', (e) => {
    const c = e.payload; if (!cat(c.id)) S.cats.push(c);
    addChip(c); const i = ORDER.indexOf(c.id); S.scanning = CATS[ORDER[i + 1]]?.name || 'Finishing'; render();
  });
  try {
    S.cats = await api.invoke('scan');
    S.cats.forEach(addChip);
    S.info = await api.invoke('system_info');
  } catch (err) { S.scanning = 'Scan failed: ' + err; }
  un && un();
  stage.setScanning(false);
  // The scan is over: the orbit stops, a ring sweeps the floor and a check pops up.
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
async function clean(picks, flyIds) {
  for (const id of flyIds) { const ch = chips.get(id); if (ch) ch.fly = 0; }
  setPhase('cleaning');
  const un = await api.listen('clean-progress', (e) => { const [d, t] = e.payload; el.sub.textContent = t ? `${Math.round(100 * d / t)}%` : ''; });
  let rep = { freed: 0, recycled: 0, skipped: 0 };
  try { rep = await api.invoke('clean', { picks }); } catch (err) { el.sub.textContent = 'Clean failed: ' + err; await wait(1500); }
  un && un();
  S.totals.cleaned += rep.freed + rep.recycled; S.totals.recycled += rep.recycled; S.totals.skipped += rep.skipped;
  flyIds.forEach((id) => S.cleaned.add(id));
  S.info = await api.invoke('system_info');
  stage.burst();
}
async function cleanSafe() {
  const ids = safeCats().filter((c) => S.safeOn.has(c.id) && !locked(c)).map((c) => c.id);
  if (!ids.length) return toPicks();
  const picks = ids.map((id) => { const c = cat(id); return { category: id, paths: c.review ? c.items.map((i) => i.path) : [] }; });
  closeCard();
  await clean(picks, ids);
  setPhase('freed'); el.head.classList.remove('pop'); void el.head.offsetWidth; el.head.classList.add('pop');
  await wait(2200);
  toPicks();
}
function toPicks() {
  S.queue = PICK_ORDER.filter((p) => has(cat(p)) && !S.cleaned.has(p));
  if (!S.queue.length) { setPhase('done'); stage.flash(); return; }
  S.qi = 0; S.inPicks = true; setPhase('picks'); showCard();
}

// ---------- cards ----------
let cardMode = 'pick';
function openCard() { el.wrap.setAttribute('aria-hidden', 'false'); el.body.classList.add('carded'); stage.shiftX(2.6); }
function closeCard() { el.card.classList.remove('in'); el.wrap.setAttribute('aria-hidden', 'true'); el.body.classList.remove('carded'); stage.shiftX(0); }
async function flip(fill) {
  if (el.card.classList.contains('in')) { el.card.classList.remove('in'); el.card.classList.add('out'); await wait(320); }
  el.card.classList.remove('out'); el.card.style.transition = 'none'; el.card.classList.remove('in'); void el.card.offsetWidth; el.card.style.transition = '';
  fill(); openCard(); requestAnimationFrame(() => el.card.classList.add('in'));
}
function method(c) { const [mi, mt] = METHOD[c.method]; el.cMethod.innerHTML = icon(mi, 15, 2) + `<span>${mt}</span>`; }

function showCard() {
  cardMode = 'pick';
  const id = S.queue[S.qi], c = cat(id), m = CATS[id];
  flip(() => {
    el.cIcon.innerHTML = icon(m.icon, 22, 1.7); el.cName.textContent = m.name;
    el.cSize.textContent = c.method === 'empty_bin' ? `${fmt(c.size)} · ${c.count.toLocaleString()} items` : `${fmt(c.size)} · ${c.count.toLocaleString()} files`;
    el.cStep.textContent = `${S.qi + 1} of ${S.queue.length}`;
    el.cWhat.textContent = m.what; method(c);
    el.cBar.innerHTML = ''; el.cList.innerHTML = '';
    el.cSkip.textContent = S.qi + 1 < S.queue.length ? 'Skip' : 'Skip and finish';
    el.card.classList.toggle('compact', c.method === 'empty_bin');
    if (c.method === 'empty_bin') {
      el.cList.hidden = true;
      const just = S.totals.recycled;
      el.cWhat.textContent = m.what + (just ? ` It also removes the ${fmt(just)} of extra copies just moved there.` : '') + ' This can’t be undone.';
      updateCardGo();
      // The bin may have changed since the scan, so show what it holds now.
      api.invoke('bin_size').then(([size, count]) => {
        c.size = size; c.count = count;
        el.cSize.textContent = `${fmt(size)} · ${count.toLocaleString()} items`; updateCardGo(); levels(); paintChips();
      }).catch(() => {});
      return;
    }
    el.cList.hidden = false;
    const t = S.ticks.get(id) || new Set(); S.ticks.set(id, t);
    el.cBar.innerHTML = `<button class="ghost" type="button" data-a="all">Tick all</button><button class="ghost" type="button" data-a="none">Untick all</button>`;
    el.cBar.querySelector('[data-a=all]').onclick = () => { c.items.forEach((i) => t.add(i.path)); syncTicks(); };
    el.cBar.querySelector('[data-a=none]').onclick = () => { t.clear(); syncTicks(); };
    const frag = document.createDocumentFragment();
    for (const it of c.items) {
      const li = document.createElement('li'); li.dataset.path = it.path;
      li.innerHTML = `<span class="ck">${icon('check', 13, 3)}</span><span class="nm"><b></b><small></small></span><span class="sz"></span><button class="open" type="button" title="Show in File Explorer">${icon('folder-open', 16, 1.8)}</button>`;
      li.querySelector('b').textContent = base(it.path);
      li.querySelector('small').textContent = `${dir(it.path)}${it.modified ? ' · ' + ago(it.modified) : ''}`;
      li.querySelector('.sz').textContent = fmt(it.size);
      li.querySelector('.open').onclick = (e) => { e.stopPropagation(); api.invoke('show_in_explorer', { path: it.path }); };
      li.onclick = () => { t.has(it.path) ? t.delete(it.path) : t.add(it.path); syncTicks(); };
      frag.appendChild(li);
    }
    el.cList.appendChild(frag);
    if (c.truncated) el.cList.insertAdjacentHTML('beforeend', `<li class="more">Showing the ${c.items.length.toLocaleString()} biggest.</li>`);
    syncTicks();
  });
}
function syncTicks() {
  if (cardMode !== 'pick') return;
  const id = S.queue[S.qi], t = S.ticks.get(id);
  if (t) el.cList.querySelectorAll('li[data-path]').forEach((li) => li.querySelector('.ck').classList.toggle('on', t.has(li.dataset.path)));
  updateCardGo(); paintChips(); levels();
}
function updateCardGo() {
  const c = cat(S.queue[S.qi]);
  if (c.method === 'empty_bin') { el.cGo.textContent = `Empty it · ${fmt(c.size)}`; el.cGo.disabled = false; return; }
  const n = S.ticks.get(c.id)?.size || 0;
  el.cGo.textContent = n ? `Clean ${n} · ${fmt(tickedBytes(c))}` : 'Tick what can go';
  el.cGo.disabled = n === 0;
}
async function nextCard() {
  if (S.qi >= S.queue.length) { closeCard(); setPhase('done'); stage.flash(); return; }
  setPhase('picks'); showCard();
}
el.cSkip.onclick = () => {
  if (cardMode === 'review') { closeCard(); render(); return; }
  S.qi++; nextCard();
};
el.cGo.onclick = async () => {
  if (cardMode === 'review') { closeCard(); render(); return; }
  const c = cat(S.queue[S.qi]);
  const paths = c.method === 'empty_bin' ? [] : [...(S.ticks.get(c.id) || [])];
  closeCard();
  const before = S.totals.recycled;
  await clean([{ category: c.id, paths }], c.method === 'empty_bin' || paths.length === c.items.length ? [c.id] : []);
  if (c.method === 'empty_bin') { S.totals.cleaned -= before; S.totals.recycled = 0; } // already counted when they were moved
  if (c.method !== 'empty_bin' && paths.length < c.items.length) { // keep the unticked ones for next time
    c.items = c.items.filter((i) => !paths.includes(i.path)); c.size = c.items.reduce((a, i) => a + i.size, 0); c.count = c.items.length;
    S.cleaned.add(c.id); const ch = chips.get(c.id); if (ch) ch.fly = 0;
  }
  await wait(700);
  S.qi++; nextCard();
};

// Review of the safe group: every pre-ticked category, one tick each.
function openReview() {
  cardMode = 'review';
  flip(() => {
    el.card.classList.remove('compact');
    el.cIcon.innerHTML = icon('sparkles', 22, 1.7); el.cName.textContent = 'Safe to clean'; el.cStep.textContent = '';
    el.cSize.textContent = fmt(safeBytes()); el.cWhat.textContent = 'All ticked for you. Untick anything you want to keep.';
    el.cMethod.innerHTML = icon('rotate-ccw', 15, 2) + '<span>Duplicate copies and empty folders go to the Recycle Bin. Temp files and caches are deleted for good.</span>';
    el.cBar.innerHTML = ''; el.cList.hidden = false; el.cList.innerHTML = '';
    for (const c of safeCats()) {
      const li = document.createElement('li'); li.className = 'row2';
      const lk = locked(c);
      li.innerHTML = `<span class="ck ${S.safeOn.has(c.id) && !lk ? 'on' : ''}">${icon('check', 13, 3)}</span><span class="nm"><b></b><small></small></span><span class="sz"></span>`;
      li.querySelector('b').textContent = CATS[c.id].name;
      li.querySelector('small').textContent = lk ? 'Needs admin' : c.id === 'duplicates' ? `${c.count} extra copies · one of each kept` : CATS[c.id].what;
      li.querySelector('.sz').textContent = c.size ? fmt(c.size) : `${c.count} folders`;
      li.onclick = () => { if (lk) return relaunch(); S.safeOn.has(c.id) ? S.safeOn.delete(c.id) : S.safeOn.add(c.id); li.querySelector('.ck').classList.toggle('on'); el.cSize.textContent = fmt(safeBytes()); render(); };
      el.cList.appendChild(li);
    }
    el.cSkip.textContent = 'Close'; el.cGo.textContent = 'Done'; el.cGo.disabled = false;
  });
}

// ---------- buttons ----------
async function relaunch() { const ok = await api.invoke('relaunch_admin'); if (!ok) el.sub.textContent = 'Admin restart was cancelled'; }
el.admin.onclick = () => { if (!S.info?.is_admin) relaunch(); };
el.alt.onclick = () => { if (S.phase === 'safe') openReview(); };
el.go.onclick = () => {
  if (S.phase === 'idle' || S.phase === 'done') scan();
  else if (S.phase === 'found') toSafe();
  else if (S.phase === 'safe') (safeBytes() ? cleanSafe() : toPicks());
};
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cardMode === 'review') { closeCard(); render(); } });

(async () => { S.info = await api.invoke('system_info'); render(); })();
