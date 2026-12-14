//! Windows-specific calls: disk space, admin check, Recycle Bin, relaunch as admin.
//! Everything here is local; nothing opens a network connection.

use std::path::{Path, PathBuf};

#[derive(serde::Serialize, Clone)]
pub struct DriveInfo {
    pub letter: String,
    pub total: u64,
    pub free: u64,
}

pub fn system_drive() -> PathBuf {
    let d = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    PathBuf::from(format!("{}\\", d.trim_end_matches('\\')))
}

pub fn windows_dir() -> PathBuf {
    std::env::var("SystemRoot")
        .or_else(|_| std::env::var("windir"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("C:\\Windows"))
}

/// File attributes that mean "do not touch": reparse points (junctions,
/// symlinks) and cloud placeholders that would download if read.
#[cfg(windows)]
pub fn skip_attrs(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const REPARSE: u32 = 0x400;
    const OFFLINE: u32 = 0x1000;
    const RECALL_ON_OPEN: u32 = 0x40000;
    const RECALL_ON_DATA_ACCESS: u32 = 0x400000;
    meta.file_attributes() & (REPARSE | OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0
}
#[cfg(not(windows))]
pub fn skip_attrs(meta: &std::fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}

#[cfg(windows)]
fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn drive_info() -> DriveInfo {
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let root = system_drive();
    let w = wide(root.as_os_str());
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut avail, &mut total, &mut free) };
    DriveInfo { letter: root.to_string_lossy().trim_end_matches('\\').to_string(), total, free: avail }
}
#[cfg(not(windows))]
pub fn drive_info() -> DriveInfo {
    DriveInfo { letter: "C:".into(), total: 476 * 1_000_000_000, free: 61 * 1_000_000_000 }
}

/// True when running from the Microsoft Store (MSIX) package. The Store build
/// leaves out the two admin-only cleanups, because a packaged app can't
/// restart itself elevated without an extra restricted capability.
#[cfg(windows)]
pub fn is_packaged() -> bool {
    use windows_sys::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    const APPMODEL_ERROR_NO_PACKAGE: u32 = 15700;
    let mut len: u32 = 0;
    let r = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    r != APPMODEL_ERROR_NO_PACKAGE
}
#[cfg(not(windows))]
pub fn is_packaged() -> bool {
    false
}

#[cfg(windows)]
pub fn is_admin() -> bool {
    unsafe { windows_sys::Win32::UI::Shell::IsUserAnAdmin() != 0 }
}
#[cfg(not(windows))]
pub fn is_admin() -> bool {
    false
}

/// Size and item count of the Recycle Bin on all drives.
#[cfg(windows)]
pub fn recycle_bin_size() -> (u64, u64) {
    use windows_sys::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};
    let mut info: SHQUERYRBINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHQUERYRBINFO>() as u32;
    let hr = unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) };
    if hr < 0 { return (0, 0); }
    (info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64)
}
#[cfg(not(windows))]
pub fn recycle_bin_size() -> (u64, u64) {
    (0, 0)
}

#[cfg(windows)]
pub fn empty_recycle_bin() -> bool {
    use windows_sys::Win32::UI::Shell::{
        SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
    };
    let hr = unsafe {
        SHEmptyRecycleBinW(
            std::ptr::null_mut(),
            std::ptr::null(),
            (SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND) as _,
        )
    };
    hr >= 0
}
#[cfg(not(windows))]
pub fn empty_recycle_bin() -> bool {
    false
}

/// Moves files to the Recycle Bin (undoable). Returns true if the shell call succeeded.
#[cfg(windows)]
pub fn to_recycle_bin(paths: &[PathBuf]) -> bool {
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        FO_DELETE, SHFILEOPSTRUCTW,
    };
    if paths.is_empty() { return true; }
    // pFrom is a list of NUL-terminated paths ending with an extra NUL.
    let mut from: Vec<u16> = Vec::new();
    for p in paths {
        let mut w = wide(p.as_os_str());
        from.append(&mut w);
    }
    from.push(0);
    let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    op.wFunc = FO_DELETE as _;
    op.pFrom = from.as_ptr();
    op.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as _;
    let r = unsafe { SHFileOperationW(&mut op) };
    r == 0
}
#[cfg(not(windows))]
pub fn to_recycle_bin(_paths: &[PathBuf]) -> bool {
    false
}

/// Starts a second copy of the app with the Windows admin prompt.
#[cfg(windows)]
pub fn relaunch_as_admin() -> bool {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let Ok(exe) = std::env::current_exe() else { return false };
    let verb = wide(std::ffi::OsStr::new("runas"));
    let file = wide(exe.as_os_str());
    let h = unsafe {
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL as _)
    };
    (h as isize) > 32
}
#[cfg(not(windows))]
pub fn relaunch_as_admin() -> bool {
    false
}

/// Opens Explorer with the file selected. Local process only.
pub fn show_in_explorer(path: &Path) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer.exe").arg("/select,").arg(path).spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}

/// Runs a program through the Windows shell (so its own admin prompt can show) and waits for it to close.
#[cfg(windows)]
pub fn run_and_wait(verb: &str, file: &str, args: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{WaitForSingleObject, INFINITE};
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let v = wide(std::ffi::OsStr::new(verb));
    let f = wide(std::ffi::OsStr::new(file));
    let a = wide(std::ffi::OsStr::new(args));
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = v.as_ptr();
    info.lpFile = f.as_ptr();
    info.lpParameters = if args.is_empty() { std::ptr::null() } else { a.as_ptr() };
    info.nShow = SW_SHOWNORMAL as _;
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        return Err("The uninstaller didn't start, or its admin prompt was cancelled".into());
    }
    if !info.hProcess.is_null() {
        unsafe {
            WaitForSingleObject(info.hProcess, INFINITE);
            CloseHandle(info.hProcess);
        }
    }
    Ok(())
}
#[cfg(not(windows))]
pub fn run_and_wait(_verb: &str, _file: &str, _args: &str) -> Result<(), String> {
    Err("Windows only".into())
}

/// Opens a Windows page by its own address (ms-settings:..., windowsdefender:). Local only.
pub fn open_windows_page(uri: &str) -> bool {
    const ALLOWED: &[&str] = &["ms-settings:appsfeatures", "ms-settings:startupapps", "windowsdefender:"];
    if !ALLOWED.contains(&uri) {
        return false;
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let verb = wide(std::ffi::OsStr::new("open"));
        let file = wide(std::ffi::OsStr::new(uri));
        let h = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL as _) };
        (h as isize) > 32
    }
    #[cfg(not(windows))]
    {
        false
    }
}
