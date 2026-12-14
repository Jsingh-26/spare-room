// Sample data so the screen can be previewed in an ordinary browser. Not used inside the app.
const GB = 1e9, now = Date.now() / 1000;
const it = (path, size, days, note) => ({ path, size, modified: now - days * 86400, ...(note ? { note } : {}) });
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
export function mockApi() {
  const handlers = {};
  let free = 61.4 * GB;
  return {
    listen: async (ev, cb) => { handlers[ev] = cb; return () => delete handlers[ev]; },
    invoke: async (cmd, args) => {
      if (cmd === 'system_info') return { drive: { letter: 'C:', total: 476 * GB, free }, is_admin: false, version: 'preview' };
      if (cmd === 'scan') {
        for (const c of CATS) { await new Promise((r) => setTimeout(r, window.__fast ? 0 : 260)); handlers['scan-progress']?.({ payload: c }); }
        return CATS;
      }
      if (cmd === 'clean') { await new Promise((r) => setTimeout(r, window.__fast ? 0 : 900)); free += 21.8 * GB; return { freed: 8.9 * GB, recycled: 12.9 * GB, deleted: 7.7 * GB, emptied: 1.2 * GB, skipped: 3, needs_admin_skipped: false }; }
      return false;
    },
  };
}
