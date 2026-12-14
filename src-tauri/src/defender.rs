//! Virus check: runs a quick scan with Microsoft Defender, which is part of Windows.
//! Spare Room has no virus engine of its own; it starts Defender's command-line tool
//! and reports what Defender says. Spare Room itself opens no network connection.

use serde::Serialize;

#[derive(Serialize)]
pub struct ScanResult {
    /// "clean", "threats", or "unavailable"
    pub outcome: &'static str,
    /// Defender's own words, last few lines, for the details view.
    pub detail: String,
}

#[cfg(windows)]
pub fn quick_scan() -> ScanResult {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let pf = std::env::var_os("ProgramFiles").map(std::path::PathBuf::from).unwrap_or_else(|| r"C:\Program Files".into());
    let tool = pf.join(r"Windows Defender\MpCmdRun.exe");
    if !tool.exists() {
        return ScanResult { outcome: "unavailable", detail: "Microsoft Defender isn't on this PC.".into() };
    }
    let out = std::process::Command::new(&tool)
        .args(["-Scan", "-ScanType", "1"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Err(e) => ScanResult { outcome: "unavailable", detail: e.to_string() },
        Ok(o) => {
            let text = String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr);
            let tail: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let detail = tail[tail.len().saturating_sub(6)..].join("\n");
            match o.status.code() {
                Some(0) => ScanResult { outcome: "clean", detail },
                Some(2) => ScanResult { outcome: "threats", detail },
                _ => ScanResult { outcome: "unavailable", detail },
            }
        }
    }
}
#[cfg(not(windows))]
pub fn quick_scan() -> ScanResult {
    ScanResult { outcome: "unavailable", detail: "Windows only".into() }
}
