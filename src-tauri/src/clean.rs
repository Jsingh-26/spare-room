//! Removes only what the last scan found and the user picked.

use crate::scan::{Found, Method};
use crate::sys;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

#[derive(Deserialize)]
pub struct Pick {
    pub category: String,
    /// For review categories: the ticked paths. Ignored for the others (whole category).
    #[serde(default)]
    pub paths: Vec<String>,
}

/// What happened in one category.
#[derive(Serialize, Default, Clone, Debug)]
pub struct CatResult {
    /// Bytes gone for good (deleted, or emptied from the bin).
    pub freed: u64,
    /// Bytes moved to the Recycle Bin (still on disk until the bin is emptied).
    pub recycled: u64,
    /// Files or folders that are gone from where they were.
    pub items: u64,
    /// Files or folders that could not be removed (usually open in another app).
    pub skipped: u64,
}

#[derive(Serialize, Default, Debug)]
pub struct Report {
    pub freed: u64,
    pub recycled: u64,
    pub deleted: u64,
    pub emptied: u64,
    pub skipped: u64,
    pub needs_admin_skipped: bool,
    pub by_cat: HashMap<String, CatResult>,
    /// The Recycle Bin after this clean: bytes and items. Includes anything this clean moved there.
    pub bin_after: u64,
    pub bin_items_after: u64,
    /// When the bin was emptied but Windows kept something (e.g. a drive that needs admin).
    pub bin_left: u64,
}

pub fn run(
    found: &HashMap<&'static str, Found>,
    picks: &[Pick],
    is_admin: bool,
    mut progress: impl FnMut(u64, u64),
) -> Report {
    let mut r = Report::default();
    let mut to_recycle: Vec<(&str, PathBuf, u64)> = Vec::new();
    let mut to_delete: Vec<(&str, PathBuf, u64)> = Vec::new();
    let mut to_rmdir: Vec<(&str, PathBuf)> = Vec::new();
    let mut del_roots: Vec<PathBuf> = Vec::new();
    let mut empty_bin = false;
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for pick in picks {
        let Some((&id, f)) = found.get_key_value(pick.category.as_str()) else { continue };
        if f.needs_admin && !is_admin {
            r.needs_admin_skipped = true;
            continue;
        }
        r.by_cat.entry(id.to_string()).or_default();
        // Only paths that this scan found in this category are accepted.
        let allowed: HashMap<&Path, u64> = f.files.iter().map(|(p, s)| (p.as_path(), *s)).collect();
        let ticked: Vec<(PathBuf, u64)> = pick.paths.iter().map(PathBuf::from).filter_map(|p| allowed.get(p.as_path()).map(|s| (p.clone(), *s))).collect();
        match f.method {
            Method::EmptyBin => empty_bin = true,
            Method::Delete => {
                for (p, s) in &f.files {
                    if seen.insert(p.clone()) { to_delete.push((id, p.clone(), *s)); }
                }
                del_roots.extend(f.roots.iter().cloned());
            }
            Method::Recycle => {
                for (p, s) in ticked {
                    if seen.insert(p.clone()) { to_recycle.push((id, p, s)); }
                }
            }
            Method::RemoveEmpty => {
                for (p, _) in ticked {
                    if seen.insert(p.clone()) { to_rmdir.push((id, p)); }
                }
            }
        }
    }

    let total = (to_recycle.len() + to_delete.len() + to_rmdir.len()) as u64 + empty_bin as u64;
    let mut done = 0u64;
    progress(done, total);

    // Empty the Recycle Bin first, so files recycled in this same run stay restorable.
    // Then check it really is empty, and say so if Windows kept anything.
    if empty_bin {
        let (gone, left, left_items) = sys::empty_recycle_bin_checked();
        r.emptied = gone;
        r.bin_left = left;
        let c = r.by_cat.entry("recycle_bin".into()).or_default();
        c.freed = gone;
        if left_items > 0 { c.skipped = left_items; r.skipped += left_items; }
        done += 1;
        progress(done, total);
    }

    // Personal files: Recycle Bin, in batches.
    for chunk in to_recycle.chunks(64) {
        let paths: Vec<PathBuf> = chunk.iter().map(|c| c.1.clone()).collect();
        sys::to_recycle_bin(&paths);
        for (id, p, s) in chunk {
            let c = r.by_cat.entry(id.to_string()).or_default();
            if p.exists() { c.skipped += 1; r.skipped += 1; } else { c.recycled += s; c.items += 1; r.recycled += s; }
        }
        done += chunk.len() as u64;
        progress(done, total);
    }

    // Empty folders: removed only if they are still empty now. Nothing in them, nothing to restore.
    for (id, p) in &to_rmdir {
        let c = r.by_cat.entry(id.to_string()).or_default();
        if remove_empty_tree(p) { c.items += 1; } else { c.skipped += 1; r.skipped += 1; }
        done += 1;
    }
    if !to_rmdir.is_empty() { progress(done, total); }

    // Temp files and caches: deleted for good (they rebuild themselves). Files in use are skipped.
    for (i, (id, p, s)) in to_delete.iter().enumerate() {
        let c = r.by_cat.entry(id.to_string()).or_default();
        match fs::remove_file(p) {
            Ok(_) => { r.deleted += s; c.freed += s; c.items += 1; }
            Err(_) if !p.exists() => {} // already gone (an app tidied it), nothing to report
            Err(_) => { r.skipped += 1; c.skipped += 1; }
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
    let (b, n) = sys::recycle_bin_size();
    r.bin_after = b;
    r.bin_items_after = n;
    r
}

/// Removes a folder and the empty folders inside it. Stops, keeping the rest, if a file turned up.
fn remove_empty_tree(p: &Path) -> bool {
    match fs::symlink_metadata(p) {
        Ok(m) => { if !m.is_dir() || sys::skip_attrs(&m) { return false; } }
        Err(_) => return true, // already gone
    }
    for e in WalkDir::new(p).follow_links(false).contents_first(true).into_iter() {
        let Ok(e) = e else { return false };
        if !e.file_type().is_dir() { return false; }
        if fs::remove_dir(e.path()).is_err() { return false; }
    }
    !p.exists()
}
