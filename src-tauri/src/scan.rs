//! Finds space that can come back. Read-only: nothing here deletes anything.

use crate::sys;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

/// How a category is cleaned.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Method {
    /// Moved to the Recycle Bin, restorable. Used for anything personal.
    Recycle,
    /// Deleted for good. Only for temp files and caches that rebuild themselves.
    Delete,
    /// Empties the Recycle Bin.
    EmptyBin,
}

#[derive(Serialize, Clone)]
pub struct Item {
    pub path: String,
    pub size: u64,
    pub modified: i64,
    /// When the file was made on this PC (0 if Windows doesn't say).
    pub created: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Category {
    pub id: &'static str,
    pub size: u64,
    pub count: u64,
    pub method: Method,
    pub needs_admin: bool,
    /// Personal files: the user ticks individual items. Otherwise the whole category goes.
    pub review: bool,
    /// Items for the UI. For non-review categories, only the biggest few (display only).
    pub items: Vec<Item>,
    pub truncated: bool,
}

/// Full file list kept in the backend so cleaning only ever touches what the scan found.
pub struct Found {
    pub method: Method,
    pub needs_admin: bool,
    #[allow(dead_code)]
    pub review: bool,
    pub files: Vec<(PathBuf, u64)>,
    pub roots: Vec<PathBuf>,
}

pub const DOWNLOAD_DAYS: u64 = 90;
pub const INSTALLER_DAYS: u64 = 14;
pub const TEMP_HOURS: u64 = 24;
const LARGE: u64 = 1_000_000_000;
const DUP_MIN: u64 = 1_000_000;
const UI_ITEMS: usize = 4000;

fn mtime(meta: &fs::Metadata) -> SystemTime {
    meta.modified().unwrap_or(UNIX_EPOCH)
}
fn secs(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}
fn older_than(meta: &fs::Metadata, d: Duration) -> bool {
    SystemTime::now().duration_since(mtime(meta)).map(|a| a > d).unwrap_or(false)
}

/// Walks a folder without following links, junctions or cloud placeholders.
fn walk(root: &Path, skip_dirs: &[PathBuf]) -> impl Iterator<Item = (PathBuf, fs::Metadata)> {
    let skip: Vec<PathBuf> = skip_dirs.to_vec();
    WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(move |e| {
            if e.depth() == 0 { return true; }
            if skip.iter().any(|s| e.path() == s) { return false; }
            match e.metadata() {
                Ok(m) => !sys::skip_attrs(&m),
                Err(_) => false,
            }
        })
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok().map(|m| (e.into_path(), m)))
}

fn local_appdata() -> Option<PathBuf> {
    dirs::data_local_dir()
}

fn is_installer(p: &Path) -> bool {
    matches!(
        p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref(),
        Some("exe" | "msi" | "msix" | "msixbundle" | "appx" | "appxbundle")
    )
}

fn collect(roots: Vec<PathBuf>, keep: impl Fn(&Path, &fs::Metadata) -> bool) -> Vec<(PathBuf, u64)> {
    let mut out = Vec::new();
    for r in roots.iter().filter(|r| r.exists()) {
        for (p, m) in walk(r, &[]) {
            if keep(&p, &m) { out.push((p, m.len())); }
        }
    }
    out
}

fn browser_cache_roots() -> Vec<PathBuf> {
    let mut v = Vec::new();
    let Some(la) = local_appdata() else { return v };
    for base in [
        "Google\\Chrome\\User Data",
        "Microsoft\\Edge\\User Data",
        "BraveSoftware\\Brave-Browser\\User Data",
        "Vivaldi\\User Data",
    ] {
        let ud = la.join(base);
        if !ud.exists() { continue; }
        for top in ["ShaderCache", "GrShaderCache", "GraphiteDawnCache"] { v.push(ud.join(top)); }
        if let Ok(rd) = fs::read_dir(&ud) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name == "Default" || name.starts_with("Profile ") || name == "Guest Profile" {
                    for c in ["Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache"] {
                        v.push(e.path().join(c));
                    }
                }
            }
        }
    }
    let ff = la.join("Mozilla\\Firefox\\Profiles");
    if let Ok(rd) = fs::read_dir(&ff) {
        for e in rd.flatten() {
            v.push(e.path().join("cache2"));
            v.push(e.path().join("startupCache"));
        }
    }
    v
}

fn duplicates(roots: &[PathBuf]) -> Vec<(PathBuf, u64, PathBuf)> {
    let mut by_size: HashMap<u64, Vec<(PathBuf, SystemTime)>> = HashMap::new();
    for r in roots.iter().filter(|r| r.exists()) {
        for (p, m) in walk(r, &[]) {
            if m.len() >= DUP_MIN { by_size.entry(m.len()).or_default().push((p, mtime(&m))); }
        }
    }
    let mut out = Vec::new();
    for (size, files) in by_size.into_iter().filter(|(_, f)| f.len() > 1) {
        // Quick pass on the first 64 KB, then a full hash for files that still match.
        let mut by_head: HashMap<[u8; 32], Vec<(PathBuf, SystemTime)>> = HashMap::new();
        for (p, t) in files {
            if let Some(h) = hash_file(&p, Some(65536)) { by_head.entry(h).or_default().push((p, t)); }
        }
        for (_, group) in by_head.into_iter().filter(|(_, g)| g.len() > 1) {
            let mut by_full: HashMap<[u8; 32], Vec<(PathBuf, SystemTime)>> = HashMap::new();
            for (p, t) in group {
                if let Some(h) = hash_file(&p, None) { by_full.entry(h).or_default().push((p, t)); }
            }
            for (_, mut same) in by_full.into_iter().filter(|(_, g)| g.len() > 1) {
                // Which copy stays: one in Documents, Pictures, Videos or Music first, then
                // Desktop, then Downloads; among equals, the oldest. The others are offered.
                same.sort_by(|a, b| keep_rank(&a.0).cmp(&keep_rank(&b.0)).then(a.1.cmp(&b.1)).then(a.0.cmp(&b.0)));
                let original = same[0].0.clone();
                for (p, _) in same.into_iter().skip(1) { out.push((p, size, original.clone())); }
            }
        }
    }
    out
}

fn keep_rank(p: &Path) -> u8 {
    let under = |d: Option<PathBuf>| d.map(|d| p.starts_with(d)).unwrap_or(false);
    if under(dirs::download_dir()) { 2 } else if under(dirs::desktop_dir()) { 1 } else { 0 }
}

fn hash_file(p: &Path, limit: Option<u64>) -> Option<[u8; 32]> {
    let f = fs::File::open(p).ok()?;
    let mut h = blake3::Hasher::new();
    let mut r: Box<dyn Read> = match limit { Some(n) => Box::new(f.take(n)), None => Box::new(f) };
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = r.read(&mut buf).ok()?;
        if n == 0 { break; }
        h.update(&buf[..n]);
    }
    Some(*h.finalize().as_bytes())
}

fn empty_folders(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for r in roots.iter().filter(|r| r.exists()) {
        for e in WalkDir::new(r).follow_links(false).min_depth(1).into_iter().filter_map(|e| e.ok()) {
            if !e.file_type().is_dir() { continue; }
            if let Ok(m) = e.metadata() { if sys::skip_attrs(&m) { continue; } }
            if is_empty_tree(e.path()) {
                // Report only the top-most empty folder.
                if !out.iter().any(|o: &PathBuf| e.path().starts_with(o)) { out.push(e.into_path()); }
            }
        }
    }
    out
}
fn is_empty_tree(p: &Path) -> bool {
    match fs::read_dir(p) {
        Ok(rd) => rd.flatten().all(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && is_empty_tree(&e.path())),
        Err(_) => false,
    }
}

fn user_folders() -> Vec<PathBuf> {
    [dirs::download_dir(), dirs::document_dir(), dirs::desktop_dir(), dirs::picture_dir(), dirs::video_dir(), dirs::audio_dir()]
        .into_iter()
        .flatten()
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn add(
    progress: &mut impl FnMut(&Category),
    id: &'static str,
    method: Method,
    needs_admin: bool,
    review: bool,
    roots: Vec<PathBuf>,
    mut files: Vec<(PathBuf, u64)>,
    notes: HashMap<PathBuf, String>,
    cats: &mut Vec<Category>,
    found: &mut HashMap<&'static str, Found>,
) {
    files.sort_by(|a, b| b.1.cmp(&a.1));
    let size = files.iter().map(|f| f.1).sum();
    let shown = if review { UI_ITEMS } else { 30 };
    let items = files
        .iter()
        .take(shown)
        .map(|(p, s)| Item {
            path: p.to_string_lossy().to_string(),
            size: *s,
            modified: fs::symlink_metadata(p).map(|m| secs(mtime(&m))).unwrap_or(0),
            created: fs::symlink_metadata(p).ok().and_then(|m| m.created().ok()).map(secs).unwrap_or(0),
            note: notes.get(p).cloned(),
        })
        .collect::<Vec<_>>();
    let c = Category { id, size, count: files.len() as u64, method, needs_admin, review, truncated: files.len() > items.len(), items };
    progress(&c);
    cats.push(c);
    found.insert(id, Found { method, needs_admin, review, files, roots });
}

/// Runs every check. `progress(id)` is called after each category.
pub fn scan_all(progress: impl FnMut(&Category)) -> (Vec<Category>, HashMap<&'static str, Found>) {
    scan_some(|_| true, progress)
}

/// Runs only the checks `want` asks for (the scheduled clean uses this for the safe ones).
pub fn scan_some(want: impl Fn(&str) -> bool, mut progress: impl FnMut(&Category)) -> (Vec<Category>, HashMap<&'static str, Found>) {
    let mut cats = Vec::new();
    let mut found: HashMap<&'static str, Found> = HashMap::new();
    let downloads = dirs::download_dir();
    let la = local_appdata();
    let win = sys::windows_dir();

    // 1. Your temp files
    if want("user_temp") {
        let tmp = vec![std::env::temp_dir()];
        let f = collect(tmp.clone(), |_, m| older_than(m, Duration::from_secs(TEMP_HOURS * 3600)));
        add(&mut progress, "user_temp", Method::Delete, false, false, tmp, f, HashMap::new(), &mut cats, &mut found);
    }

    // 2. Browser caches
    if want("browser_cache") {
        let roots = browser_cache_roots();
        let f = collect(roots.clone(), |_, _| true);
        add(&mut progress, "browser_cache", Method::Delete, false, false, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 3. Crash dumps and error reports (yours)
    if want("crash_dumps") {
        let roots: Vec<PathBuf> = la.iter().flat_map(|l| [l.join("CrashDumps"), l.join("Microsoft\\Windows\\WER\\ReportArchive"), l.join("Microsoft\\Windows\\WER\\ReportQueue")]).collect();
        let f = collect(roots.clone(), |_, _| true);
        add(&mut progress, "crash_dumps", Method::Delete, false, false, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 4. Old downloads (not installers)
    let roots: Vec<PathBuf> = downloads.iter().cloned().collect();
    if want("old_downloads") {
        let f = collect(roots.clone(), |p, m| !is_installer(p) && older_than(m, Duration::from_secs(DOWNLOAD_DAYS * 86400)));
        add(&mut progress, "old_downloads", Method::Recycle, false, true, roots.clone(), f, HashMap::new(), &mut cats, &mut found);
    }

    // 5. Old installers in Downloads
    if want("old_installers") {
        let f = collect(roots.clone(), |p, m| is_installer(p) && older_than(m, Duration::from_secs(INSTALLER_DAYS * 86400)));
        add(&mut progress, "old_installers", Method::Recycle, false, true, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 6. Duplicate files in your folders
    if want("duplicates") {
        let uf = user_folders();
        let d = duplicates(&uf);
        let notes: HashMap<PathBuf, String> = d.iter().map(|(p, _, o)| (p.clone(), o.to_string_lossy().to_string())).collect();
        let f = d.into_iter().map(|(p, s, _)| (p, s)).collect();
        add(&mut progress, "duplicates", Method::Recycle, false, true, uf.clone(), f, notes, &mut cats, &mut found);
    }

    // 7. Large files (1 GB+) anywhere in your profile except AppData
    if want("large_files") {
        let home = dirs::home_dir();
        let roots: Vec<PathBuf> = home.iter().cloned().collect();
        let skip: Vec<PathBuf> = home.iter().map(|h| h.join("AppData")).collect();
        let mut f = Vec::new();
        for r in &roots {
            for (p, m) in walk(r, &skip) { if m.len() >= LARGE { f.push((p, m.len())); } }
        }
        add(&mut progress, "large_files", Method::Recycle, false, true, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 8. Empty folders
    if want("empty_folders") {
        let roots: Vec<PathBuf> = [dirs::download_dir(), dirs::document_dir(), dirs::desktop_dir()].into_iter().flatten().collect();
        let f = empty_folders(&roots).into_iter().map(|p| (p, 0)).collect();
        add(&mut progress, "empty_folders", Method::Recycle, false, true, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 9. Recycle Bin
    if want("recycle_bin") {
        let (bin_size, bin_count) = sys::recycle_bin_size();
        let c = Category { id: "recycle_bin", size: bin_size, count: bin_count, method: Method::EmptyBin, needs_admin: false, review: false, items: vec![], truncated: false };
        progress(&c);
        cats.push(c);
        found.insert("recycle_bin", Found { method: Method::EmptyBin, needs_admin: false, review: false, files: vec![], roots: vec![] });
    }

    // 10-11 need admin, which the Store (packaged) build doesn't offer.
    if sys::is_packaged() {
        return (cats, found);
    }

    // 10. Windows temp (admin)
    if want("windows_temp") {
        let roots = vec![win.join("Temp")];
        let f = collect(roots.clone(), |_, m| older_than(m, Duration::from_secs(TEMP_HOURS * 3600)));
        add(&mut progress, "windows_temp", Method::Delete, true, false, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    // 11. Windows Update download cache (admin)
    if want("update_cache") {
        let roots = vec![win.join("SoftwareDistribution\\Download")];
        let f = collect(roots.clone(), |_, _| true);
        add(&mut progress, "update_cache", Method::Delete, true, false, roots, f, HashMap::new(), &mut cats, &mut found);
    }

    (cats, found)
}
