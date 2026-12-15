//! Test folders. On Linux a fake home is made and pointed to with HOME and XDG variables.
//! On Windows (the GitHub test machine) the real known folders are used, with test files in
//! their own sub-folders, and the real Recycle Bin. Each test file runs in its own process.
#![allow(dead_code)]

#[cfg(not(windows))]
use spare_room_core_tests::sys;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use std::sync::{Mutex, MutexGuard};

// Tests change process-wide settings (folders, Stop), so they take turns.
static TURN: Mutex<()> = Mutex::new(());

pub fn file(p: &Path, bytes: &[u8], age_days: f64) {
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, bytes).unwrap();
    age(p, age_days);
}
pub fn age(p: &Path, days: f64) {
    let t = SystemTime::now() - Duration::from_secs_f64(days * 86400.0);
    fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
}

pub struct Dirs {
    _turn: MutexGuard<'static, ()>,
    pub root: PathBuf,
    pub tag: String,
    pub downloads: PathBuf,
    pub documents: PathBuf,
    pub desktop: PathBuf,
    pub videos: PathBuf,
    pub la: PathBuf,
    pub temp: PathBuf,
    /// Only on Linux: a stand-in Windows folder (on Windows the real one is never touched by tests).
    pub win: Option<PathBuf>,
}

pub fn setup(name: &str) -> Dirs {
    let turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    spare_room_core_tests::scan::STOP.store(false, std::sync::atomic::Ordering::Relaxed);
    let tag = format!("sr-test-{name}-{}", std::process::id());
    let root = std::env::temp_dir().join(&tag);
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let temp = root.join("Temp");
    fs::create_dir_all(&temp).unwrap();
    std::env::set_var("TMPDIR", &temp);
    std::env::set_var("TMP", &temp);
    std::env::set_var("TEMP", &temp);
    let mut win = None;
    if cfg!(not(windows)) {
        let home = root.join("home");
        let cfg = home.join(".config");
        fs::create_dir_all(&cfg).unwrap();
        fs::write(cfg.join("user-dirs.dirs"), "XDG_DOWNLOAD_DIR=\"$HOME/Downloads\"\nXDG_DOCUMENTS_DIR=\"$HOME/Documents\"\nXDG_DESKTOP_DIR=\"$HOME/Desktop\"\nXDG_PICTURES_DIR=\"$HOME/Pictures\"\nXDG_VIDEOS_DIR=\"$HOME/Videos\"\nXDG_MUSIC_DIR=\"$HOME/Music\"\n").unwrap();
        for d in ["Downloads", "Documents", "Desktop", "Pictures", "Videos", "Music"] { fs::create_dir_all(home.join(d)).unwrap(); }
        std::env::set_var("HOME", &home);
        std::env::set_var("XDG_CONFIG_HOME", &cfg);
        std::env::set_var("XDG_DATA_HOME", home.join("AppData/Local"));
        std::env::set_var("SystemRoot", root.join("Windows"));
        win = Some(root.join("Windows"));
        #[cfg(not(windows))]
        { let _ = fs::remove_dir_all(sys::fake_trash()); }
    }
    let sub = |d: Option<PathBuf>| { let p = d.unwrap().join(&tag); fs::create_dir_all(&p).unwrap(); p };
    let la = dirs::data_local_dir().unwrap();
    fs::create_dir_all(&la).unwrap();
    Dirs {
        downloads: sub(dirs::download_dir()),
        documents: sub(dirs::document_dir()),
        desktop: sub(dirs::desktop_dir()),
        videos: sub(dirs::video_dir()),
        la, temp, win, root, tag, _turn: turn,
    }
}

impl Dirs {
    pub fn cleanup(&self) {
        for d in [&self.downloads, &self.documents, &self.desktop, &self.videos, &self.root] { let _ = fs::remove_dir_all(d); }
    }
}
