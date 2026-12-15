//! Scan, clean, scan again, for every category, the way the app's screens do it.

mod common;
use common::*;
use spare_room_core_tests::{clean, scan, sys};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

type Found = HashMap<&'static str, scan::Found>;
fn has(found: &Found, id: &str, p: &Path) -> bool { found.get(id).map(|f| f.files.iter().any(|(x, _)| x == p)).unwrap_or(false) }
fn pick(found: &Found, id: &str, only: &[&PathBuf]) -> clean::Pick {
    // Tick only our own test files, so on a real PC nothing else is touched.
    let paths = found[id].files.iter().filter(|(p, _)| only.is_empty() || only.iter().any(|o| o == &p)).map(|(p, _)| p.to_string_lossy().to_string()).collect();
    clean::Pick { category: id.into(), paths }
}

struct Fx {
    old_tmp: PathBuf, fresh_tmp: PathBuf, cache: PathBuf, dump: PathBuf, old_dl: PathBuf, new_dl: PathBuf, setup_exe: PathBuf,
    dup_keep: PathBuf, dup_copy: PathBuf, big: PathBuf, empty: PathBuf, win_tmp: Option<PathBuf>, upd: Option<PathBuf>,
}

fn fixtures(d: &Dirs) -> Fx {
    let mb2: Vec<u8> = (0..2_000_000u32).map(|i| (i % 251) as u8 ^ d.tag.len() as u8).collect();
    let f = Fx {
        old_tmp: d.temp.join("old.tmp"), fresh_tmp: d.temp.join("fresh.tmp"),
        cache: d.la.join(if cfg!(windows) { "Google/Chrome/User Data" } else { "Google\\Chrome\\User Data" }).join("Default").join("Cache").join(format!("{}-f_000001", d.tag)),
        dump: d.la.join("CrashDumps").join(format!("{}.dmp", d.tag)),
        old_dl: d.downloads.join("report-2025.pdf"), new_dl: d.downloads.join("this-week.pdf"), setup_exe: d.downloads.join("setup-tool.exe"),
        dup_keep: d.documents.join("photo-album.zip"), dup_copy: d.desktop.join("photo-album (1).zip"),
        big: d.videos.join("holiday.mkv"), empty: d.documents.join("Old project"),
        win_tmp: d.win.as_ref().map(|w| w.join("Temp").join("cbs.log.tmp")),
        upd: d.win.as_ref().map(|w| w.join("SoftwareDistribution\\Download").join("abc").join("kb.cab")),
    };
    file(&f.old_tmp, b"old temp", 3.0);
    file(&f.fresh_tmp, b"fresh temp", 0.0);
    file(&f.cache, &[1u8; 5000], 0.0);
    file(&f.dump, &[3u8; 4000], 1.0);
    file(&f.old_dl, &[4u8; 6000], 120.0);
    file(&f.new_dl, &[4u8; 100], 2.0);
    file(&f.setup_exe, &[5u8; 7000], 30.0);
    file(&f.dup_keep, &mb2, 10.0);
    file(&f.dup_copy, &mb2, 1.0);
    fs::File::create(&f.big).unwrap().set_len(1_100_000_000).unwrap(); // sparse: 1.1 GB on paper
    fs::create_dir_all(f.empty.join("assets")).unwrap();
    if let Some(p) = &f.win_tmp { file(p, &[10u8; 900], 5.0); }
    if let Some(p) = &f.upd { file(p, &[11u8; 1200], 5.0); }
    f
}

const PICKS_THEN_BIN: [&str; 4] = ["old_downloads", "large_files", "old_installers", "recycle_bin"];

#[test]
fn scan_clean_rescan_every_category() {
    let d = setup("cycle");
    let f = fixtures(&d);
    // Something already in the bin
    let thrown = d.documents.join("thrown-away.txt");
    file(&thrown, &[9u8; 800], 1.0);
    assert!(sys::to_recycle_bin(&[thrown.clone()]), "moving to the Recycle Bin works");
    assert!(!thrown.exists());

    // Three rounds of scan, clean, scan again.
    for round in 1..=3 {
        let (cats, found) = scan::scan_all(|_| {});
        let by: HashMap<_, _> = cats.iter().map(|c| (c.id, c)).collect();
        if round == 1 {
            assert!(has(&found, "user_temp", &f.old_tmp) && !has(&found, "user_temp", &f.fresh_tmp), "temp: old found, fresh kept");
            assert!(has(&found, "browser_cache", &f.cache));
            assert!(has(&found, "crash_dumps", &f.dump));
            assert!(has(&found, "old_downloads", &f.old_dl) && !has(&found, "old_downloads", &f.new_dl));
            assert!(has(&found, "old_installers", &f.setup_exe));
            assert!(has(&found, "duplicates", &f.dup_copy) && !has(&found, "duplicates", &f.dup_keep), "the Desktop copy goes, the Documents one stays");
            assert!(has(&found, "large_files", &f.big));
            assert!(has(&found, "empty_folders", &f.empty));
            assert!(by["recycle_bin"].count >= 1, "bin holds the thrown-away file");
            if let Some(p) = &f.win_tmp { assert!(has(&found, "windows_temp", p)); }
            if let Some(p) = &f.upd { assert!(has(&found, "update_cache", p)); }
        }
        for c in &cats { assert!(c.cut.is_none(), "{} was cut short: {:?}", c.id, c.cut); }

        // Safe clean (one button). Temp, cache and crash folders are cleaned whole, as in the app.
        let mut safe = vec![pick(&found, "user_temp", &[]), pick(&found, "browser_cache", &[]), pick(&found, "crash_dumps", &[]),
            pick(&found, "duplicates", &[&f.dup_copy]), pick(&found, "empty_folders", &[&f.empty])];
        if d.win.is_some() { safe.push(pick(&found, "windows_temp", &[])); safe.push(pick(&found, "update_cache", &[])); }
        let r = clean::run(&found, &safe, true, |_, _| {});
        println!("round {round} safe: {:?}", r.by_cat);
        if round == 1 {
            assert_eq!(r.by_cat["empty_folders"].recycled, 0, "empty folders skip the bin");
            assert_eq!(r.by_cat["duplicates"].recycled, 2_000_000, "the extra copy waits in the bin");
            assert!(!f.empty.exists() && !f.dup_copy.exists() && !f.old_tmp.exists() && !f.cache.exists() && !f.dump.exists());
        }
        // Your picks with our files ticked, then the bin last.
        for id in PICKS_THEN_BIN {
            let only: Vec<&PathBuf> = vec![&f.old_dl, &f.big, &f.setup_exe];
            let r = clean::run(&found, &[pick(&found, id, if id == "recycle_bin" { &[] } else { &only })], false, |_, _| {});
            if id == "recycle_bin" {
                println!("round {round} bin: emptied {} left {} after {}/{}", r.emptied, r.bin_left, r.bin_after, r.bin_items_after);
                assert_eq!(r.bin_items_after, 0, "the bin is empty after emptying (round {round})");
            } else if round == 1 {
                assert_eq!(r.by_cat[id].items, 1, "{id}");
                assert_eq!(r.by_cat[id].skipped, 0, "{id}");
            }
        }
        // Scan again: none of our files is found, the bin is empty.
        let (cats2, found2) = scan::scan_all(|_| {});
        for p in [&f.old_tmp, &f.cache, &f.dump, &f.old_dl, &f.setup_exe, &f.dup_copy, &f.big, &f.empty] {
            for (id, fd) in &found2 { assert!(!fd.files.iter().any(|(x, _)| x == p), "round {round}: {} still found in {id}", p.display()); }
        }
        let bin = cats2.iter().find(|c| c.id == "recycle_bin").unwrap();
        assert_eq!((bin.count, bin.size), (0, 0), "round {round}: bin empty on rescan");
        // What must stay
        assert!(f.fresh_tmp.exists() && f.new_dl.exists() && f.dup_keep.exists());
        // Put the test files back for the next round.
        let _ = fixtures(&d);
    }
    d.cleanup();
}

#[test]
fn bin_first_order_refills_it() {
    // Why 1.3 kept finding data in the bin: picks cleaned after the bin card land in it.
    let d = setup("binfirst");
    let f = fixtures(&d);
    let (_, found) = scan::scan_all(|_| {});
    let _ = clean::run(&found, &[pick(&found, "recycle_bin", &[])], false, |_, _| {});
    for id in ["old_downloads", "large_files", "old_installers"] {
        let _ = clean::run(&found, &[pick(&found, id, &[&f.old_dl, &f.big, &f.setup_exe])], false, |_, _| {});
    }
    let (n, _) = (sys::recycle_bin_size().1, 0);
    assert!(n >= 3, "bin refilled by later picks");
    let _ = sys::empty_recycle_bin_checked();
    d.cleanup();
}

#[test]
fn refuses_what_it_should() {
    let d = setup("refuse");
    let f = fixtures(&d);
    let (_, found) = scan::scan_all(|_| {});
    // A file that can't be removed is counted against its own section.
    // (Linux: a folder where the file was. The Windows locked-file test is in stress.rs.)
    fs::remove_file(&f.dump).unwrap();
    fs::create_dir(&f.dump).unwrap();
    let r = clean::run(&found, &[pick(&found, "crash_dumps", &[&f.dump]), pick(&found, "user_temp", &[])], false, |_, _| {});
    assert!(r.by_cat["crash_dumps"].skipped >= 1);
    assert_eq!(r.by_cat["user_temp"].skipped, 0);
    // An empty folder that got a file after the scan is kept.
    fs::write(f.empty.join("assets").join("new.txt"), b"x").unwrap();
    let r = clean::run(&found, &[pick(&found, "empty_folders", &[&f.empty])], false, |_, _| {});
    assert_eq!(r.by_cat["empty_folders"].skipped, 1);
    assert!(f.empty.join("assets").join("new.txt").exists());
    // A path the scan did not find is refused.
    let r = clean::run(&found, &[clean::Pick { category: "old_downloads".into(), paths: vec![f.new_dl.to_string_lossy().into()] }], false, |_, _| {});
    assert_eq!(r.by_cat["old_downloads"].items, 0);
    assert!(f.new_dl.exists());
    // Admin-only sections are refused without admin.
    if let Some(p) = &f.win_tmp {
        let r = clean::run(&found, &[pick(&found, "windows_temp", &[])], false, |_, _| {});
        assert!(r.needs_admin_skipped);
        assert!(p.exists());
    }
    d.cleanup();
}
