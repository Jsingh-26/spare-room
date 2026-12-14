//! Removes only what the last scan found and the user picked.

use crate::scan::{Found, Method};
use crate::sys;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use walkdir::WalkDir;

#[derive(Deserialize)]
pub struct Pick {
    pub category: String,
    /// For review categories: the ticked paths. Ignored for the others (whole category).
    #[serde(default)]
    pub paths: Vec<String>,
}

#[derive(Serialize, Default)]
pub struct Report {
    pub freed: u64,
    pub recycled: u64,
    pub deleted: u64,
    pub emptied: u64,
    pub skipped: u64,
    pub needs_admin_skipped: bool,
}

pub fn run(
    found: &HashMap<&'static str, Found>,
    picks: &[Pick],
    is_admin: bool,
    mut progress: impl FnMut(u64, u64),
) -> Report {
    let mut r = Report::default();
    let mut to_recycle: Vec<(PathBuf, u64)> = Vec::new();
    let mut to_delete: Vec<(PathBuf, u64)> = Vec::new();
    let mut del_roots: Vec<PathBuf> = Vec::new();
    let mut empty_bin = false;
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for pick in picks {
        let Some(f) = found.get(pick.category.as_str()) else { continue };
        if f.needs_admin && !is_admin {
            r.needs_admin_skipped = true;
            continue;
        }
        match f.method {
            Method::EmptyBin => empty_bin = true,
            Method::Delete => {
                for (p, s) in &f.files {
                    if seen.insert(p.clone()) { to_delete.push((p.clone(), *s)); }
                }
                del_roots.extend(f.roots.iter().cloned());
            }
            Method::Recycle => {
                // Only paths that this scan found in this category are accepted.
                let allowed: HashMap<&std::path::Path, u64> = f.files.iter().map(|(p, s)| (p.as_path(), *s)).collect();
                for s in &pick.paths {
                    let p = PathBuf::from(s);
                    if let Some(size) = allowed.get(p.as_path()) {
                        if seen.insert(p.clone()) { to_recycle.push((p, *size)); }
                    }
                }
            }
        }
    }

    let total = (to_recycle.len() + to_delete.len()) as u64 + empty_bin as u64;
    let mut done = 0u64;
    progress(done, total);

    // Empty the Recycle Bin first, so files recycled in this run stay restorable.
    if empty_bin {
        let (before, _) = sys::recycle_bin_size();
        if sys::empty_recycle_bin() { r.emptied = before; } else { r.skipped += 1; }
        done += 1;
        progress(done, total);
    }

    // Personal files: Recycle Bin, in batches.
    for chunk in to_recycle.chunks(64) {
        let paths: Vec<PathBuf> = chunk.iter().map(|c| c.0.clone()).collect();
        sys::to_recycle_bin(&paths);
        for (p, s) in chunk {
            if p.exists() { r.skipped += 1; } else { r.recycled += s; }
        }
        done += chunk.len() as u64;
        progress(done, total);
    }

    // Temp files and caches: deleted for good (they rebuild themselves). Files in use are skipped.
    for (i, (p, s)) in to_delete.iter().enumerate() {
        match fs::remove_file(p) {
            Ok(_) => r.deleted += s,
            Err(_) => r.skipped += 1,
        }
        if i % 200 == 0 { progress(done + i as u64, total); }
    }
    done += to_delete.len() as u64;
    // Tidy the now-empty sub-folders inside those cache/temp folders (never the folder itself).
    for root in del_roots {
        for e in WalkDir::new(&root).follow_links(false).min_depth(1).contents_first(true).into_iter().filter_map(|e| e.ok()) {
            if e.file_type().is_dir() {
                if let Ok(m) = e.metadata() { if sys::skip_attrs(&m) { continue; } }
                let _ = fs::remove_dir(e.path());
            }
        }
    }

    progress(done, total);
    // Recycled files still use space until the bin is emptied, so they are reported separately.
    r.freed = r.deleted + r.emptied;
    r
}
