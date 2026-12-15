//! "Start Spare Room with Windows" and the desktop shortcut. Both are for the signed-in user only
//! (HKCU and their own Desktop), so no admin prompt is needed.

use serde::Serialize;
use std::path::PathBuf;

const RUN_NAME: &str = "Spare Room";

#[derive(Serialize)]
pub struct Settings {
    /// Spare Room opens (minimised) when you sign in to Windows.
    pub run_at_startup: bool,
    /// "Spare Room" is on the desktop.
    pub desktop_shortcut: bool,
    /// False in the Store build, where Windows manages both.
    pub available: bool,
    /// True until the first-run card has been seen once.
    pub first_run: bool,
}

fn data_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("SpareRoom"))
}

fn shortcut_path() -> Option<PathBuf> {
    dirs::desktop_dir().map(|d| d.join("Spare Room.lnk"))
}

pub fn get() -> Settings {
    Settings {
        run_at_startup: startup_on(),
        desktop_shortcut: shortcut_path().map(|p| p.exists()).unwrap_or(false),
        available: !crate::sys::is_packaged(),
        first_run: data_dir().map(|d| !d.join("welcomed").exists()).unwrap_or(false),
    }
}

pub fn mark_welcomed() {
    if let Some(d) = data_dir() {
        let _ = std::fs::create_dir_all(&d);
        let _ = std::fs::write(d.join("welcomed"), b"1");
    }
}

fn exe() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| e.to_string())
}

// ---------- start with Windows ----------
#[cfg(windows)]
fn startup_on() -> bool {
    use winreg::enums::*;
    use winreg::RegKey;
    let hk = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(run) = hk.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") else { return false };
    let Ok(cmd) = run.get_value::<String, _>(RUN_NAME) else { return false };
    let points_here = exe().map(|e| cmd.to_lowercase().contains(&e.to_string_lossy().to_lowercase())).unwrap_or(false);
    // Task Manager's "Disable" is stored here: first byte 3 = off.
    let off = hk
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run")
        .and_then(|k| k.get_raw_value(RUN_NAME))
        .map(|v| v.bytes.first().map(|b| b & 1 == 1).unwrap_or(false))
        .unwrap_or(false);
    points_here && !off
}
#[cfg(not(windows))]
fn startup_on() -> bool {
    false
}

#[cfg(windows)]
pub fn set_startup(on: bool) -> Result<(), String> {
    use winreg::enums::*;
    use winreg::RegKey;
    if crate::sys::is_packaged() { return Err("packaged".into()); }
    let hk = RegKey::predef(HKEY_CURRENT_USER);
    let (run, _) = hk.create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run").map_err(|e| e.to_string())?;
    // Clear any "disabled" mark Task Manager left, so the switch means what it says.
    if let Ok(k) = hk.open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run", KEY_SET_VALUE) {
        let _ = k.delete_value(RUN_NAME);
    }
    if on {
        let cmd = format!("\"{}\" --startup", exe()?.display());
        run.set_value(RUN_NAME, &cmd).map_err(|e| e.to_string())
    } else {
        match run.delete_value(RUN_NAME) {
            Ok(_) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}
#[cfg(not(windows))]
pub fn set_startup(_on: bool) -> Result<(), String> {
    Err("Windows only".into())
}

// ---------- desktop shortcut ----------
#[cfg(windows)]
pub fn set_desktop_shortcut(on: bool) -> Result<(), String> {
    let path = shortcut_path().ok_or("No desktop folder")?;
    if !on {
        return match std::fs::remove_file(&path) {
            Ok(_) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    let exe = exe()?;
    let dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    use windows::core::{Interface, HSTRING};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); // already set up on this thread is fine
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
        link.SetPath(&HSTRING::from(exe.as_os_str())).map_err(|e| e.to_string())?;
        link.SetWorkingDirectory(&HSTRING::from(dir.as_os_str())).map_err(|e| e.to_string())?;
        link.SetDescription(&HSTRING::from("Spare Room: offline cleanup")).map_err(|e| e.to_string())?;
        link.SetIconLocation(&HSTRING::from(exe.as_os_str()), 0).map_err(|e| e.to_string())?;
        let file: IPersistFile = link.cast().map_err(|e| e.to_string())?;
        file.Save(&HSTRING::from(path.as_os_str()), true).map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[cfg(not(windows))]
pub fn set_desktop_shortcut(_on: bool) -> Result<(), String> {
    Err("Windows only".into())
}
