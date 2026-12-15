mod apps;
mod clean;
mod defender;
mod scan;
mod schedule;
mod settings;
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
fn settings_get() -> settings::Settings {
    settings::get()
}

#[tauri::command]
fn settings_set(what: String, on: bool) -> Result<settings::Settings, String> {
    match what.as_str() {
        "startup" => settings::set_startup(on)?,
        "desktop" => settings::set_desktop_shortcut(on)?,
        "welcomed" => settings::mark_welcomed(),
        _ => return Err("unknown setting".into()),
    }
    Ok(settings::get())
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

#[derive(serde::Serialize, Clone)]
struct Tick {
    id: &'static str,
    files: u64,
    hashed: u64,
}

#[tauri::command]
async fn scan(app: tauri::AppHandle) -> Result<Vec<scan::Category>, String> {
    use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
    scan::STOP.store(false, Relaxed);
    let app2 = app.clone();
    // A progress line every third of a second: which check, how many files, how much compared.
    let running = Arc::new(AtomicBool::new(true));
    let (r2, app3) = (running.clone(), app.clone());
    std::thread::spawn(move || {
        while r2.load(Relaxed) {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let id = *scan::CURRENT.lock().unwrap();
            let _ = app3.emit("scan-tick", Tick { id, files: scan::FILES.load(Relaxed), hashed: scan::HASHED.load(Relaxed) });
        }
    });
    let res = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_all(|c| {
            let _ = app2.emit("scan-progress", c.clone());
        })
    })
    .await;
    running.store(false, Relaxed);
    let (cats, found) = res.map_err(|e| e.to_string())?;
    let state: State<AppState> = app.state();
    *state.found.lock().unwrap() = found;
    Ok(cats)
}

/// Stops the whole scan; what was found so far is kept.
#[tauri::command]
fn scan_stop() {
    scan::STOP.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Skips the check that is running now and goes on with the next one.
#[tauri::command]
fn scan_skip() {
    scan::SKIP.store(true, std::sync::atomic::Ordering::Relaxed);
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

/// Keeps the window inside the screen at any Windows scaling (100%, 125%, 150%...).
fn fit_to_screen(w: &tauri::WebviewWindow) {
    let Ok(Some(m)) = w.current_monitor() else { return };
    let sf = m.scale_factor();
    let area = m.work_area();
    let (aw, ah) = (area.size.width as f64 / sf, area.size.height as f64 / sf);
    let Ok(size) = w.inner_size() else { return };
    let (cw, ch) = (size.width as f64 / sf, size.height as f64 / sf);
    // Leave room for the title bar and a little margin.
    let (mw, mh) = (aw * 0.94, (ah - 40.0) * 0.96);
    if cw > mw || ch > mh {
        let _ = w.set_size(tauri::LogicalSize::new(cw.min(mw), ch.min(mh)));
        let _ = w.center();
    }
}

pub fn run() {
    // Started by the Windows schedule: clean the chosen safe items with no window, then quit.
    if std::env::args().any(|a| a == "--auto-clean") {
        schedule::run("schedule");
        return;
    }
    // Used by the Windows test machine: scan this PC with no window and write what was found.
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--self-test") {
        let out = args.get(i + 1).cloned().unwrap_or_else(|| "spare-room-self-test.json".into());
        let t = std::time::Instant::now();
        let (cats, _) = scan::scan_all(|_| {});
        let summary = serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"),
            "seconds": t.elapsed().as_secs_f64(),
            "admin": sys::is_admin(),
            "bin": sys::recycle_bin_size(),
            "sections": cats.iter().map(|c| serde_json::json!({"id": c.id, "count": c.count, "bytes": c.size, "cut": c.cut})).collect::<Vec<_>>(),
        });
        let _ = std::fs::write(out, serde_json::to_string_pretty(&summary).unwrap_or_default());
        return;
    }
    let at_login = std::env::args().any(|a| a == "--startup");
    tauri::Builder::default()
        .manage(AppState::default())
        .setup(move |app| {
            if let Some(w) = app.get_webview_window("main") {
                fit_to_screen(&w);
                // Started with Windows: wait in the taskbar instead of popping up.
                if at_login { let _ = w.minimize(); }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![scan_stop, scan_skip, settings_get, settings_set, bin_size, schedule_get, schedule_set, schedule_run_now, list_apps, uninstall_app, startup_list, startup_set, defender_scan, open_windows_page, system_info, scan, clean, relaunch_admin, show_in_explorer])
        .build(tauri::generate_context!())
        .expect("error while running Spare Room")
        .run(|_, event| {
            // Closing the window ends everything at once, even mid-scan or mid-hash.
            if let tauri::RunEvent::Exit = event {
                scan::STOP.store(true, std::sync::atomic::Ordering::Relaxed);
                std::process::exit(0);
            }
        });
}
