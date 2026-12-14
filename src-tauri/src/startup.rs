//! Startup apps: the programs Windows starts when you sign in.
//! Switching one off works the way Task Manager does it: Windows keeps a small
//! "approved" flag for each entry, and the entry itself is left in place,
//! so switching it back on restores it exactly. Nothing opens a network connection.

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct StartupApp {
    /// Opaque id the screen hands back to switch it.
    pub id: String,
    pub name: String,
    /// What runs, as Windows has it.
    pub command: String,
    /// "you" (only your account) or "everyone" (all accounts on this PC).
    pub scope: &'static str,
    pub enabled: bool,
    /// Changing it needs admin rights (entries for everyone).
    pub needs_admin: bool,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::*;
    use winreg::RegKey;

    const RUN: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
    const APPROVED: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

    /// (id tag, hive, registry view, approved sub-key, scope)
    fn sources() -> Vec<(&'static str, isize, u32, &'static str, &'static str)> {
        vec![
            ("ur", HKEY_CURRENT_USER as isize, 0, "Run", "you"),
            ("mr", HKEY_LOCAL_MACHINE as isize, KEY_WOW64_64KEY, "Run", "everyone"),
            ("m3", HKEY_LOCAL_MACHINE as isize, KEY_WOW64_32KEY, "Run32", "everyone"),
        ]
    }

    fn approved_enabled(hive: isize, sub: &str, name: &str) -> bool {
        let k = RegKey::predef(hive as _).open_subkey_with_flags(format!(r"{APPROVED}\{sub}"), KEY_READ | KEY_WOW64_64KEY);
        match k.and_then(|k| k.get_raw_value(name)) {
            // First byte even (2, 6) = on, odd (3, 7) = off. Missing = on.
            Ok(v) => v.bytes.first().map(|b| b % 2 == 0).unwrap_or(true),
            Err(_) => true,
        }
    }

    fn startup_folder(common: bool) -> Option<std::path::PathBuf> {
        if common {
            std::env::var_os("ProgramData").map(|p| std::path::PathBuf::from(p).join(r"Microsoft\Windows\Start Menu\Programs\StartUp"))
        } else {
            dirs::config_dir().map(|p| p.join(r"Microsoft\Windows\Start Menu\Programs\Startup"))
        }
    }

    pub fn list() -> Vec<StartupApp> {
        let admin = crate::sys::is_admin();
        let mut out = Vec::new();
        for (tag, hive, view, sub, scope) in sources() {
            let Ok(k) = RegKey::predef(hive as _).open_subkey_with_flags(RUN, KEY_READ | view) else { continue };
            for (name, _) in k.enum_values().flatten() {
                let command: String = k.get_value(&name).unwrap_or_default();
                if name.is_empty() || command.trim().is_empty() {
                    continue;
                }
                out.push(StartupApp {
                    id: format!("{tag}:{name}"),
                    enabled: approved_enabled(hive, sub, &name),
                    name,
                    command,
                    scope,
                    needs_admin: scope == "everyone" && !admin,
                });
            }
        }
        for (common, tag, hive) in [(false, "uf", HKEY_CURRENT_USER as isize), (true, "mf", HKEY_LOCAL_MACHINE as isize)] {
            let Some(dir) = startup_folder(common) else { continue };
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let file = e.file_name().to_string_lossy().to_string();
                if file.eq_ignore_ascii_case("desktop.ini") {
                    continue;
                }
                let name = file.rsplit_once('.').map(|(a, _)| a.to_string()).unwrap_or(file.clone());
                out.push(StartupApp {
                    id: format!("{tag}:{file}"),
                    enabled: approved_enabled(hive, "StartupFolder", &file),
                    name,
                    command: e.path().to_string_lossy().to_string(),
                    scope: if common { "everyone" } else { "you" },
                    needs_admin: common && !admin,
                });
            }
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        out
    }

    pub fn set(id: &str, on: bool) -> Result<(), String> {
        let (tag, name) = id.split_once(':').ok_or("Unknown entry")?;
        let (hive, sub) = match tag {
            "ur" => (HKEY_CURRENT_USER as isize, "Run"),
            "mr" => (HKEY_LOCAL_MACHINE as isize, "Run"),
            "m3" => (HKEY_LOCAL_MACHINE as isize, "Run32"),
            "uf" => (HKEY_CURRENT_USER as isize, "StartupFolder"),
            "mf" => (HKEY_LOCAL_MACHINE as isize, "StartupFolder"),
            _ => return Err("Unknown entry".into()),
        };
        // Only entries that are really listed can be switched.
        if !list().iter().any(|a| a.id == id) {
            return Err("This entry is no longer there".into());
        }
        let (k, _) = RegKey::predef(hive as _)
            .create_subkey_with_flags(format!(r"{APPROVED}\{sub}"), KEY_READ | KEY_WRITE | KEY_WOW64_64KEY)
            .map_err(|_| "Windows didn't allow the change. Entries for everyone need admin rights.".to_string())?;
        // Same 12 bytes Task Manager writes: a flag, then the time it was switched off.
        let mut bytes = vec![0u8; 12];
        if on {
            bytes[0] = 2;
        } else {
            bytes[0] = 3;
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let ft = (now + 11_644_473_600) * 10_000_000;
            bytes[4..12].copy_from_slice(&ft.to_le_bytes());
        }
        k.set_raw_value(name, &winreg::RegValue { bytes: bytes.into(), vtype: REG_BINARY })
            .map_err(|_| "Windows didn't allow the change. Entries for everyone need admin rights.".to_string())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn list() -> Vec<StartupApp> { Vec::new() }
    pub fn set(_id: &str, _on: bool) -> Result<(), String> { Err("Windows only".into()) }
}

pub use imp::{list, set};
