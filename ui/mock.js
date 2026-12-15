// Sample data so the screen can be previewed in an ordinary browser. Not used inside the app.
const GB = 1e9, now = Date.now() / 1000;
const it = (path, size, days, note) => ({ path, size, modified: now - days * 86400, created: now - (days + 3 + (size % 40)) * 86400, ...(note ? { note } : {}) });
const CATS = [
  { id: 'user_temp', size: 2.1 * GB, count: 4210, method: 'delete', needs_admin: false, review: false, items: [it('C:\\Users\\you\\AppData\\Local\\Temp\\setup_cache.bin', 0.4 * GB, 9)], truncated: true },
  { id: 'browser_cache', size: 4.6 * GB, count: 31877, method: 'delete', needs_admin: false, review: false, items: [it('C:\\Users\\you\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache\\Cache_Data\\data_3', 0.2 * GB, 1)], truncated: true },
  { id: 'crash_dumps', size: 0.6 * GB, count: 12, method: 'delete', needs_admin: false, review: false, items: [], truncated: false },
  { id: 'old_downloads', size: 11.2 * GB, count: 6, method: 'recycle', needs_admin: false, review: true, truncated: false, items: [
    it('C:\\Users\\you\\Downloads\\ubuntu-24.04-desktop.iso', 5.9 * GB, 400), it('C:\\Users\\you\\Downloads\\Q3_site_walkthrough.mp4', 3.4 * GB, 240),
    it('C:\\Users\\you\\Downloads\\photos_backup_2024.zip', 0.81 * GB, 330), it('C:\\Users\\you\\Downloads\\screen-recording-0412.mkv', 0.27 * GB, 210),
    it('C:\\Users\\you\\Downloads\\fonts_pack.zip', 0.1 * GB, 130), it('C:\\Users\\you\\Downloads\\old\\notes.pdf', 0.72 * GB, 500)] },
  { id: 'old_installers', size: 2.7 * GB, count: 3, method: 'recycle', needs_admin: false, review: true, truncated: false, items: [
    it('C:\\Users\\you\\Downloads\\blender-4.2-windows-x64.msi', 0.37 * GB, 180), it('C:\\Users\\you\\Downloads\\OfficeSetup.exe', 1.9 * GB, 300), it('C:\\Users\\you\\Downloads\\ZoomInstaller.exe', 0.43 * GB, 90)] },
  { id: 'duplicates', size: 1.9 * GB, count: 2, method: 'recycle', needs_admin: false, review: true, truncated: false, items: [
    it('C:\\Users\\you\\Desktop\\holiday (1).mp4', 1.2 * GB, 60, 'C:\\Users\\you\\Videos\\holiday.mp4'), it('C:\\Users\\you\\Documents\\deck-final-final.pptx', 0.7 * GB, 30, 'C:\\Users\\you\\Documents\\deck-final.pptx')] },
  { id: 'large_files', size: 18.4 * GB, count: 2, method: 'recycle', needs_admin: false, review: true, truncated: false, items: [
    it('C:\\Users\\you\\VMs\\Windows 11.vhdx', 14.3 * GB, 200), it('C:\\Users\\you\\Videos\\raw-footage.mov', 4.1 * GB, 90)] },
  { id: 'empty_folders', size: 0, count: 14, method: 'recycle', needs_admin: false, review: true, truncated: false, items: [it('C:\\Users\\you\\Documents\\New folder', 0, 300)] },
  { id: 'recycle_bin', size: 1.2 * GB, count: 1204, method: 'empty_bin', needs_admin: false, review: false, items: [], truncated: false },
  { id: 'windows_temp', size: 3.8 * GB, count: 900, method: 'delete', needs_admin: true, review: false, items: [], truncated: false },
  { id: 'update_cache', size: 6.3 * GB, count: 120, method: 'delete', needs_admin: true, review: false, items: [], truncated: false },
];

const app = (name, publisher, gb, days, kind, flag, all) => ({ id: (kind === 'store' ? 's:' : 'd:u:') + name, name, publisher, version: '1.0', size: gb * GB, installed: now - days * 86400, kind, all_users: !!all, often_unneeded: !!flag });
let APPS = [
  app('Microsoft Visual Studio Code', 'Microsoft Corporation', 0.42, 60, 'desktop', false, true),
  app('Candy Crush Saga', 'king.com', 0.31, 400, 'store', true),
  app('Spotify', 'Spotify AB', 0.36, 210, 'store', true),
  app('Zoom Workplace', 'Zoom Communications', 0.52, 120, 'desktop'),
  app('McAfee LiveSafe', 'McAfee, LLC', 1.1, 420, 'desktop', true, true),
  app('Blender', 'Blender Foundation', 1.6, 180, 'desktop', false, true),
  app('Clipchamp', 'Microsoft Corp.', 0.21, 400, 'store', true),
  app('Notepad++', 'Notepad++ Team', 0.015, 30, 'desktop', false, true),
  app('Microsoft Solitaire Collection', 'Microsoft Studios', 0.12, 400, 'store', true),
  app('Python 3.12', 'Python Software Foundation', 0.21, 90, 'desktop'),
];
const STARTUP = [
  { id: 'ur:OneDrive', name: 'OneDrive', command: '"C:\\Users\\you\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe" /background', scope: 'you', enabled: true, needs_admin: false },
  { id: 'ur:Spotify', name: 'Spotify', command: 'C:\\Users\\you\\AppData\\Roaming\\Spotify\\Spotify.exe /minimized', scope: 'you', enabled: true, needs_admin: false },
  { id: 'ur:Zoom', name: 'Zoom', command: '"C:\\Users\\you\\AppData\\Roaming\\Zoom\\bin\\Zoom.exe" --autostart', scope: 'you', enabled: false, needs_admin: false },
  { id: 'mr:SecurityHealth', name: 'Windows Security notification icon', command: '%windir%\\system32\\SecurityHealthSystray.exe', scope: 'everyone', enabled: true, needs_admin: true },
  { id: 'uf:Send to OneNote.lnk', name: 'Send to OneNote', command: 'C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Send to OneNote.lnk', scope: 'you', enabled: true, needs_admin: false },
];
export function mockApi() {
  const handlers = {};
  const store = new URLSearchParams(location.search).has('store'); // preview the Store build
  const cats = store ? CATS.filter((c) => !c.needs_admin) : CATS;
  let free = 61.4 * GB, bin = [1.2 * GB, 1204];
  let sched = { enabled: false, cats: ['user_temp', 'browser_cache', 'crash_dumps'], every: 'week', hour: 13 }, lastRun = null;
  return {
    listen: async (ev, cb) => { handlers[ev] = cb; return () => delete handlers[ev]; },
    invoke: async (cmd, args) => {
      if (cmd === 'bin_size') return bin;
      if (cmd === 'list_apps') { await new Promise((r) => setTimeout(r, 300)); return APPS.map((a) => ({ ...a })); }
      if (cmd === 'uninstall_app') { await new Promise((r) => setTimeout(r, 1500)); APPS = APPS.filter((a) => a.id !== args.id); return { removed: true }; }
      if (cmd === 'startup_list') return STARTUP.map((a) => ({ ...a }));
      if (cmd === 'startup_set') { const a = STARTUP.find((x) => x.id === args.id); if (a) a.enabled = args.on; return null; }
      if (cmd === 'defender_scan') { await new Promise((r) => setTimeout(r, 4000)); return { outcome: 'clean', detail: 'Scan starting...\nScan finished.' }; }
      if (cmd === 'open_windows_page') return true;
      if (cmd === 'schedule_get') return { config: sched, last: lastRun, available: !store, task_present: sched.enabled };
      if (cmd === 'schedule_set') { sched = { ...args.config }; return { config: sched, last: lastRun, available: true, task_present: sched.enabled }; }
      if (cmd === 'schedule_run_now') { await new Promise((r) => setTimeout(r, 1800)); lastRun = { at: Date.now() / 1000, freed: 1.4 * GB, recycled: 0, skipped: 3, how: 'now' }; return lastRun; }
      if (cmd === 'system_info') return { drive: { letter: 'C:', total: 476 * GB, free }, is_admin: false, packaged: store, version: 'preview' };
      if (cmd === 'scan') {
        for (const c of cats) { await new Promise((r) => setTimeout(r, window.__fast ? 0 : 260)); handlers['scan-progress']?.({ payload: c }); }
        return cats;
      }
      if (cmd === 'clean') {
        await new Promise((r) => setTimeout(r, window.__fast ? 0 : 1100));
        let freed = 0, recycled = 0;
        for (const p of args.picks) {
          const c = cats.find((x) => x.id === p.category); if (!c) continue;
          if (c.method === 'empty_bin') { freed += bin[0]; bin = [0, 0]; }
          else if (c.review) { const r = c.items.filter((i) => p.paths.includes(i.path)); recycled += r.reduce((a, i) => a + i.size, 0); bin = [bin[0] + r.reduce((a, i) => a + i.size, 0), bin[1] + r.length]; }
          else freed += c.size;
        }
        free += freed;
        return { freed, recycled, deleted: freed, emptied: 0, skipped: 0, needs_admin_skipped: false };
      }
      return false;
    },
  };
}
