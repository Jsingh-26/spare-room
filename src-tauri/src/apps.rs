//! Installed apps: the same lists Windows shows in Settings > Installed apps.
//! Desktop apps come from the registry's Uninstall keys and are removed by running
//! the app's own uninstaller. Store apps come from Windows' package manager.
//! Nothing here opens a network connection.

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct App {
    /// Opaque id the screen hands back to uninstall it.
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub version: String,
    /// Bytes, 0 when Windows doesn't say.
    pub size: u64,
    /// Unix seconds, 0 when Windows doesn't say.
    pub installed: i64,
    /// "desktop" or "store".
    pub kind: &'static str,
    /// Installed for all users: its uninstaller will ask for admin rights.
    pub all_users: bool,
    /// On the list of apps that usually come preinstalled and that many people never use.
    pub often_unneeded: bool,
}

/// Names that usually mean preinstalled extras. Matched case-insensitively against the
/// app's name and package name. Being on this list only adds a label; nothing is ticked.
const OFTEN_UNNEEDED: &[&str] = &[
    "candycrush", "candy crush", "bubblewitch", "farmville", "hiddencity", "marchofempires", "royal revolt",
    "microsoft.bingnews", "microsoft.getstarted", "microsoft.gethelp", "microsoft.microsoftsolitairecollection",
    "microsoft.mixedreality.portal", "microsoft.people", "microsoft.skypeapp", "microsoft.windowsfeedbackhub",
    "microsoft.zunevideo", "microsoft.messaging", "microsoft.oneconnect", "microsoft.print3d", "microsoft.3dbuilder",
    "microsoft.microsoft3dviewer", "microsoft.wallet", "microsoft.bingfinance", "microsoft.bingsports",
    "microsoft.microsoftofficehub", "microsoft.549981c3f5f10", "clipchamp",
    "spotifyab.spotifymusic", "disney", "bytedancepte", "tiktok", "facebook", "instagram", "amazon.com.amazon",
    "amazonvideo", "primevideo", "netflix", "linkedin", "twitter", "king.com", "booking.com", "wildtangent",
    "mcafee", "norton security", "norton 360", "avast", "dropbox promotion", "expressvpn", "cyberlink",
    "hp jumpstart", "hp support assistant", "dell digital delivery", "lenovo vantage", "asus giftbox", "acer jumpstart",
];

fn flagged(a: &str, b: &str) -> bool {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    OFTEN_UNNEEDED.iter().any(|w| a.contains(w) || b.contains(w))
}

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::*;
    use winreg::RegKey;

    const UNINSTALL: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";

    fn roots() -> [(isize, u32, &'static str); 3] {
        [
            (HKEY_LOCAL_MACHINE as isize, KEY_WOW64_64KEY, "m64"),
            (HKEY_LOCAL_MACHINE as isize, KEY_WOW64_32KEY, "m32"),
            (HKEY_CURRENT_USER as isize, 0, "u"),
        ]
    }

    fn open(root: isize, view: u32, sub: &str) -> Option<RegKey> {
        RegKey::predef(root as _).open_subkey_with_flags(sub, KEY_READ | view).ok()
    }

    fn date(s: &str) -> i64 {
        // InstallDate is "YYYYMMDD".
        let s = s.trim();
        if s.len() != 8 || !s.bytes().all(|b| b.is_ascii_digit()) {
            return 0;
        }
        let (y, m, d) = (s[0..4].parse::<i64>().unwrap_or(0), s[4..6].parse::<i64>().unwrap_or(0), s[6..8].parse::<i64>().unwrap_or(0));
        if !(1990..=2100).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
            return 0;
        }
        // Days from civil date (Howard Hinnant's algorithm).
        let y2 = if m <= 2 { y - 1 } else { y };
        let era = y2.div_euclid(400);
        let yoe = y2 - era * 400;
        let mp = (m + 9) % 12;
        let doy = (153 * mp + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        (era * 146097 + doe - 719468) * 86400
    }

    fn filetime_unix(ft: u64) -> i64 {
        if ft == 0 { 0 } else { (ft / 10_000_000) as i64 - 11_644_473_600 }
    }

    pub fn desktop_apps() -> Vec<App> {
        let mut out: Vec<App> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for (root, view, tag) in roots() {
            let Some(base) = open(root, view, UNINSTALL) else { continue };
            for name in base.enum_keys().flatten() {
                let Ok(k) = base.open_subkey_with_flags(&name, KEY_READ | view) else { continue };
                let s = |v: &str| k.get_value::<String, _>(v).unwrap_or_default();
                let n = |v: &str| k.get_value::<u32, _>(v).unwrap_or(0);
                let display = s("DisplayName");
                if display.trim().is_empty() || n("SystemComponent") == 1 || !s("ParentKeyName").is_empty() {
                    continue;
                }
                let rel = s("ReleaseType").to_lowercase();
                if rel.contains("update") || rel.contains("hotfix") {
                    continue;
                }
                if s("UninstallString").trim().is_empty() {
                    continue;
                }
                let version = s("DisplayVersion");
                if !seen.insert((display.to_lowercase(), version.clone())) {
                    continue;
                }
                let mut installed = date(&s("InstallDate"));
                if installed == 0 {
                    if let Ok(info) = k.query_info() {
                        let ft = ((info.last_write_time.dwHighDateTime as u64) << 32) | info.last_write_time.dwLowDateTime as u64;
                        installed = filetime_unix(ft);
                    }
                }
                let publisher = s("Publisher");
                out.push(App {
                    id: format!("d:{tag}:{name}"),
                    often_unneeded: flagged(&display, &publisher),
                    name: display,
                    publisher,
                    version,
                    size: n("EstimatedSize") as u64 * 1024,
                    installed,
                    kind: "desktop",
                    all_users: tag != "u",
                });
            }
        }
        out
    }

    pub fn store_apps() -> Vec<App> {
        use windows::core::HSTRING;
        use windows::ApplicationModel::PackageSignatureKind;
        use windows::Management::Deployment::{PackageManager, PackageTypes};
        let mut out = Vec::new();
        let Ok(pm) = PackageManager::new() else { return out };
        // An empty user id means "the signed-in user"; this needs no admin rights.
        let Ok(list) = pm.FindPackagesByUserSecurityIdWithPackageTypes(&HSTRING::new(), PackageTypes::Main) else { return out };
        for p in list {
            if p.IsFramework().unwrap_or(true) || p.IsResourcePackage().unwrap_or(false) {
                continue;
            }
            // System apps can't be removed, so they aren't listed.
            if matches!(p.SignatureKind(), Ok(k) if k == PackageSignatureKind::System) {
                continue;
            }
            let Ok(id) = p.Id() else { continue };
            let full = id.FullName().map(|h| h.to_string()).unwrap_or_default();
            let pname = id.Name().map(|h| h.to_string()).unwrap_or_default();
            let name = p.DisplayName().map(|h| h.to_string()).unwrap_or_default();
            if full.is_empty() || name.trim().is_empty() || name.starts_with("ms-resource:") {
                continue;
            }
            let v = id.Version().ok();
            let version = v.map(|v| format!("{}.{}.{}.{}", v.Major, v.Minor, v.Build, v.Revision)).unwrap_or_default();
            let installed = p.InstalledDate().map(|d| filetime_unix(d.UniversalTime.max(0) as u64)).unwrap_or(0);
            let size = p.InstalledPath().ok().map(|h| folder_size(&h.to_string())).unwrap_or(0);
            let publisher = p.PublisherDisplayName().map(|h| h.to_string()).unwrap_or_default();
            out.push(App {
                id: format!("s:{full}"),
                often_unneeded: flagged(&name, &pname),
                name,
                publisher,
                version,
                size,
                installed,
                kind: "store",
                all_users: false,
            });
        }
        out
    }

    fn folder_size(p: &str) -> u64 {
        walkdir::WalkDir::new(p)
            .follow_links(false)
            .into_iter()
            .flatten()
            .filter_map(|e| e.metadata().ok())
            .filter(|m| m.is_file())
            .map(|m| m.len())
            .sum()
    }

    /// Splits an UninstallString into the program and its arguments.
    fn split_command(cmd: &str) -> (String, String) {
        let c = cmd.trim();
        if let Some(rest) = c.strip_prefix('"') {
            if let Some(end) = rest.find('"') {
                return (rest[..end].to_string(), rest[end + 1..].trim().to_string());
            }
        }
        let lower = c.to_lowercase();
        if let Some(i) = lower.find(".exe") {
            let cut = i + 4;
            return (c[..cut].to_string(), c[cut..].trim().to_string());
        }
        match c.split_once(' ') {
            Some((a, b)) => (a.to_string(), b.trim().to_string()),
            None => (c.to_string(), String::new()),
        }
    }

    /// Runs the app's own uninstaller and waits for it to close.
    /// Windows and the uninstaller ask the person to confirm; nothing is removed silently.
    pub fn uninstall(id: &str) -> Result<(), String> {
        if let Some(full) = id.strip_prefix("s:") {
            use windows::core::HSTRING;
            use windows::Management::Deployment::PackageManager;
            let pm = PackageManager::new().map_err(|e| e.to_string())?;
            let op = pm.RemovePackageAsync(&HSTRING::from(full)).map_err(|e| e.to_string())?;
            op.join().map_err(|e| e.message().to_string())?;
            return Ok(());
        }
        let rest = id.strip_prefix("d:").ok_or("Unknown app")?;
        let (tag, key) = rest.split_once(':').ok_or("Unknown app")?;
        let (root, view) = match tag {
            "m64" => (HKEY_LOCAL_MACHINE as isize, KEY_WOW64_64KEY),
            "m32" => (HKEY_LOCAL_MACHINE as isize, KEY_WOW64_32KEY),
            "u" => (HKEY_CURRENT_USER as isize, 0),
            _ => return Err("Unknown app".into()),
        };
        let k = open(root, view, &format!(r"{UNINSTALL}\{key}")).ok_or("This app is no longer listed")?;
        let cmd: String = k.get_value("UninstallString").map_err(|_| "This app has no uninstaller")?;
        let (mut file, mut args) = split_command(&cmd);
        // Some MSI entries open the "change" screen with /I; /X is uninstall.
        if file.to_lowercase().ends_with("msiexec.exe") || file.eq_ignore_ascii_case("msiexec") {
            args = args.replace("/I{", "/X{").replace("/i{", "/X{");
            if file.eq_ignore_ascii_case("msiexec") {
                file = "msiexec.exe".into();
            }
        }
        let verb = if tag != "u" && !crate::sys::is_admin() { "runas" } else { "open" };
        crate::sys::run_and_wait(verb, &file, &args)
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn desktop_apps() -> Vec<App> { Vec::new() }
    pub fn store_apps() -> Vec<App> { Vec::new() }
    pub fn uninstall(_id: &str) -> Result<(), String> { Err("Windows only".into()) }
}

pub fn list() -> Vec<App> {
    let mut v = imp::desktop_apps();
    v.extend(imp::store_apps());
    v.sort_by(|a, b| b.size.cmp(&a.size));
    v
}

pub use imp::uninstall;

/// Whether an app with this id is still installed (checked after its uninstaller closes).
pub fn still_installed(id: &str) -> bool {
    list().iter().any(|a| a.id == id)
}
