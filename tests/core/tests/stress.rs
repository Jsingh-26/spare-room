//! Trying to break it: big folders, huge look-alike files, Stop and Skip mid-scan,
//! long paths, odd names, and (on Windows) a file another program holds open.

mod common;
use common::*;
use spare_room_core_tests::{clean, scan};
use std::fs;
use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant};

fn by_id(cats: &[scan::Category], id: &str) -> Option<(u64, Option<&'static str>)> {
    cats.iter().find(|c| c.id == id).map(|c| (c.count, c.cut))
}

fn many_files(d: &Dirs, n: usize) {
    for i in 0..n {
        let p = d.documents.join(format!("project-{}", i / 1000)).join(format!("sub-{}", (i / 100) % 10)).join(format!("note {i}.txt"));
        if i % 100 == 0 { fs::create_dir_all(p.parent().unwrap()).unwrap(); }
        fs::write(&p, i.to_string()).unwrap();
    }
}

#[test]
fn big_folder_scans_in_reasonable_time() {
    let d = setup("big");
    let n = if cfg!(windows) { 60_000 } else { 150_000 };
    let t = Instant::now(); many_files(&d, n); println!("made {n} files in {:?}", t.elapsed());
    let t = Instant::now();
    let (cats, _) = scan::scan_all(|_| {});
    let took = t.elapsed();
    println!("scan of {n} small files took {took:?}");
    for c in &cats { assert!(c.cut.is_none(), "{} cut: {:?}", c.id, c.cut); }
    assert!(took < Duration::from_secs(if cfg!(windows) { 180 } else { 60 }), "scan too slow: {took:?}");
    d.cleanup();
}

#[test]
fn duplicate_check_stops_at_its_time_limit() {
    let d = setup("dup-limit");
    // Files that look the same for their first 64 KB, so each needs a full read: far more than
    // the 1-second limit allows. (Sparse on Linux; real disk space on Windows, so fewer there.)
    let (n, size) = if cfg!(windows) { (12, 400_000_000) } else { (48, 2_000_000_000) };
    for i in 0..n {
        let p = d.videos.join(format!("camera-{i}.mov"));
        let f = fs::File::create(&p).unwrap();
        f.set_len(size).unwrap();
    }
    std::env::set_var("SPARE_ROOM_DUP_SECONDS", "1");
    let t = Instant::now();
    let (cats, _) = scan::scan_all(|_| {});
    let took = t.elapsed();
    std::env::remove_var("SPARE_ROOM_DUP_SECONDS");
    let (_, cut) = by_id(&cats, "duplicates").unwrap();
    println!("duplicates with a 1 s limit: whole scan {took:?}, cut {cut:?}");
    assert_eq!(cut, Some("time"));
    assert!(took < Duration::from_secs(20), "the limit held: {took:?}");
    // Everything after it still ran.
    assert!(by_id(&cats, "large_files").is_some() && by_id(&cats, "empty_folders").is_some());
    d.cleanup();
}

#[test]
fn stop_mid_scan_returns_quickly() {
    let d = setup("stop");
    many_files(&d, if cfg!(windows) { 40_000 } else { 120_000 });
    let h = std::thread::spawn(|| { let t = Instant::now(); let r = scan::scan_all(|_| {}); (r.0, t.elapsed()) });
    // Stop while the duplicate check walks the big folder.
    let t0 = Instant::now();
    while *scan::CURRENT.lock().unwrap() != "duplicates" && t0.elapsed() < Duration::from_secs(60) { std::thread::sleep(Duration::from_millis(5)); }
    std::thread::sleep(Duration::from_millis(30));
    let asked = Instant::now();
    scan::STOP.store(true, Relaxed);
    let (cats, _) = h.join().unwrap();
    let after = asked.elapsed();
    scan::STOP.store(false, Relaxed);
    println!("stopped {after:?} after the press; sections back: {:?}", cats.iter().map(|c| (c.id, c.cut)).collect::<Vec<_>>());
    assert!(after < Duration::from_secs(2), "Stop took {after:?}");
    assert!(by_id(&cats, "large_files").is_none(), "nothing ran after Stop");
    assert_eq!(by_id(&cats, "duplicates").map(|x| x.1), Some(Some("stopped")));
    d.cleanup();
}

#[test]
fn skip_one_section_and_carry_on() {
    let d = setup("skip");
    many_files(&d, if cfg!(windows) { 40_000 } else { 120_000 });
    let h = std::thread::spawn(|| scan::scan_all(|_| {}).0);
    let t0 = Instant::now();
    while *scan::CURRENT.lock().unwrap() != "duplicates" && t0.elapsed() < Duration::from_secs(60) { std::thread::sleep(Duration::from_millis(5)); }
    std::thread::sleep(Duration::from_millis(30));
    scan::SKIP.store(true, Relaxed);
    let cats = h.join().unwrap();
    println!("after Skip: {:?}", cats.iter().map(|c| (c.id, c.cut)).collect::<Vec<_>>());
    assert_eq!(by_id(&cats, "duplicates").map(|x| x.1), Some(Some("skipped")));
    let (_, cut) = by_id(&cats, "large_files").expect("large files still checked");
    assert_eq!(cut, None);
    assert!(by_id(&cats, "recycle_bin").is_some());
    d.cleanup();
}

#[test]
fn long_paths_and_odd_names() {
    let d = setup("names");
    let mut deep = d.downloads.clone();
    for i in 0..14 { deep = deep.join(format!("a fairly long folder name number {i}")); }
    let names = ["résumé ünïcödé.pdf", "日本語のファイル.zip", "emoji 🎉 file.txt", "spaces   and.dots...txt"];
    let mut made = vec![];
    for n in names { let p = deep.join(n); file(&p, n.as_bytes(), 200.0); made.push(p); }
    println!("deepest path is {} characters", made[0].to_string_lossy().len());
    let (_, found) = scan::scan_all(|_| {});
    for p in &made { assert!(found["old_downloads"].files.iter().any(|(x, _)| x == p), "found {}", p.display()); }
    let pick = clean::Pick { category: "old_downloads".into(), paths: made.iter().map(|p| p.to_string_lossy().to_string()).collect() };
    let r = clean::run(&found, &[pick], false, |_, _| {});
    let c = &r.by_cat["old_downloads"];
    println!("long paths: moved {} skipped {}", c.items, c.skipped);
    assert_eq!(c.items + c.skipped, made.len() as u64, "each file is either moved or reported, never lost track of");
    for p in &made { if p.exists() { println!("kept (Windows could not move it): {}", p.display()); } }
    let _ = spare_room_core_tests::sys::empty_recycle_bin_checked();
    d.cleanup();
}

#[cfg(windows)]
#[test]
fn file_open_in_another_program_is_skipped_not_lost() {
    use std::os::windows::fs::OpenOptionsExt;
    let d = setup("locked");
    let p = d.temp.join("in-use.log");
    file(&p, b"held open", 3.0);
    let held = fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap(); // no sharing: like an app holding it
    let (_, found) = scan::scan_all(|_| {});
    let r = clean::run(&found, &[clean::Pick { category: "user_temp".into(), paths: vec![] }], false, |_, _| {});
    assert!(r.by_cat["user_temp"].skipped >= 1, "an open file is counted as skipped");
    assert!(p.exists());
    drop(held);
    let (_, found) = scan::scan_all(|_| {});
    let r = clean::run(&found, &[clean::Pick { category: "user_temp".into(), paths: vec![] }], false, |_, _| {});
    assert_eq!(r.by_cat["user_temp"].skipped, 0);
    assert!(!p.exists(), "removed once it was closed");
    d.cleanup();
}
