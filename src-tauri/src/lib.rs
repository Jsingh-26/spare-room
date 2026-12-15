mod apps;
mod clean;
mod defender;
mod scan;
mod schedule;
mod startup;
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

/// Installed apps, desktop and Store.
#[tauri::command]
async fn list_apps() -> Result<Vec<apps::App>, String> {
    tauri::async_runtime::spawn_blocking(apps::list).await.map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct Uninstalled {
    removed: bool,
}

/// Runs one app's own uninstaller (or Windows' package removal for Store apps) and waits.
/// The screen asks the person first, one app at a time; the uninstaller then asks again.
#[tauri::command]
async fn uninstall_app(id: String) -> Result<Uninstalled, String> {
    if sys::is_packaged() {
        return Err("packaged".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        apps::uninstall(&id)?;
        Ok(Uninstalled { removed: !apps::still_installed(&id) })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn startup_list() -> Vec<startup::StartupApp> {
    startup::list()
}

#[tauri::command]
fn startup_set(id: String, on: bool) -> Result<(), String> {
    if sys::is_packaged() {
        return Err("packaged".into());
    }
    startup::set(&id, on)
}

#[tauri::command]
async fn defender_scan() -> Result<defender::ScanResult, String> {
    tauri::async_runtime::spawn_blocking(defender::quick_scan).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn schedule_get() -> schedule::State {
    schedule::state()
}

#[tauri::command]
fn schedule_set(config: schedule::Config) -> Result<schedule::State, String> {
    schedule::set(config)
}

/// Runs the scheduled clean now, so you can see what it does.
#[tauri::command]
async fn schedule_run_now(cats: Vec<String>) -> Result<schedule::LastRun, String> {
    tauri::async_runtime::spawn_blocking(move || schedule::run_cats(cats, "now")).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn open_windows_page(uri: String) -> bool {
    sys::open_windows_page(&uri)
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
    // Started by the Windows schedule: clean the chosen safe items with no window, then quit.
    if std::env::args().any(|a| a == "--auto-clean") {
        schedule::run("schedule");
        return;
    }
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![bin_size, schedule_get, schedule_set, schedule_run_now, list_apps, uninstall_app, startup_list, startup_set, defender_scan, open_windows_page, system_info, scan, clean, relaunch_admin, show_in_explorer])
        .run(tauri::generate_context!())
        .expect("error while running Spare Room");
}
