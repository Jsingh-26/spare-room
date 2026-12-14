mod clean;
mod scan;
mod sys;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};

#[derive(Default)]
struct AppState {
    found: Arc<Mutex<HashMap<&'static str, scan::Found>>>,
}

#[derive(serde::Serialize)]
struct Info {
    drive: sys::DriveInfo,
    is_admin: bool,
    packaged: bool,
    version: &'static str,
}

#[tauri::command]
fn system_info() -> Info {
    Info { drive: sys::drive_info(), is_admin: sys::is_admin(), packaged: sys::is_packaged(), version: env!("CARGO_PKG_VERSION") }
}

/// What the Recycle Bin holds right now: (bytes, items).
#[tauri::command]
fn bin_size() -> (u64, u64) {
    sys::recycle_bin_size()
}

#[tauri::command]
async fn scan(app: tauri::AppHandle) -> Result<Vec<scan::Category>, String> {
    let app2 = app.clone();
    let (cats, found) = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_all(|c| {
            let _ = app2.emit("scan-progress", c.clone());
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    let state: State<AppState> = app.state();
    *state.found.lock().unwrap() = found;
    Ok(cats)
}

#[tauri::command]
async fn clean(app: tauri::AppHandle, picks: Vec<clean::Pick>) -> Result<clean::Report, String> {
    let app2 = app.clone();
    let found = {
        let state: State<AppState> = app.state();
        state.found.clone()
    };
    let admin = sys::is_admin();
    let report = tauri::async_runtime::spawn_blocking(move || {
        let found = found.lock().unwrap();
        clean::run(&found, &picks, admin, |done, total| {
            let _ = app2.emit("clean-progress", (done, total));
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(report)
}

#[tauri::command]
fn relaunch_admin(app: tauri::AppHandle) -> bool {
    let ok = sys::relaunch_as_admin();
    if ok {
        app.exit(0);
    }
    ok
}

#[tauri::command]
fn show_in_explorer(path: String) {
    sys::show_in_explorer(std::path::Path::new(&path));
}

pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![bin_size, system_info, scan, clean, relaunch_admin, show_in_explorer])
        .run(tauri::generate_context!())
        .expect("error while running Spare Room");
}
