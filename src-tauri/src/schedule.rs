//! Scheduled clean: cleans the safe categories you chose, on a timetable.
//! It uses Windows Task Scheduler for your account only (no admin needed), runs this
//! same app with `--auto-clean`, shows no window, and touches only safe categories:
//! temp files, browser cache, crash reports and empty folders. Nothing that needs your
//! pick (downloads, large files, installers, the Recycle Bin, duplicates) is ever included.
//! Nothing here opens a network connection.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The only categories a schedule may clean.
pub const ALLOWED: &[&str] = &["user_temp", "browser_cache", "crash_dumps", "empty_folders"];
const TASK: &str = "Spare Room scheduled clean";

#[derive(Serialize, Deserialize, Clone)]
pub struct Config {
    pub enabled: bool,
    pub cats: Vec<String>,
    /// "day", "week" or "month"
    pub every: String,
    /// Hour of the day, 0-23, local time.
    pub hour: u8,
}
impl Default for Config {
    fn default() -> Self {
        Config { enabled: false, cats: vec!["user_temp".into(), "browser_cache".into(), "crash_dumps".into()], every: "week".into(), hour: 13 }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct LastRun {
    /// Unix seconds.
    pub at: i64,
    pub freed: u64,
    pub recycled: u64,
    pub skipped: u64,
    /// "schedule" or "now"
    pub how: String,
}

#[derive(Serialize)]
pub struct State {
    pub config: Config,
    pub last: Option<LastRun>,
    /// False in the Store build, where an app can't add scheduled tasks.
    pub available: bool,
    /// The Windows task is really there (it can be removed outside the app).
    pub task_present: bool,
}

fn dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("SpareRoom"))
}
fn read<T: for<'a> Deserialize<'a>>(name: &str) -> Option<T> {
    let p = dir()?.join(name);
    serde_json::from_slice(&std::fs::read(p).ok()?).ok()
}
fn write<T: Serialize>(name: &str, v: &T) -> Result<(), String> {
    let d = dir().ok_or("No app data folder")?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    std::fs::write(d.join(name), serde_json::to_vec_pretty(v).unwrap_or_default()).map_err(|e| e.to_string())
}

pub fn state() -> State {
    State { config: read("schedule.json").unwrap_or_default(), last: read("last-run.json"), available: !crate::sys::is_packaged(), task_present: task_present() }
}

pub fn set(mut c: Config) -> Result<State, String> {
    if crate::sys::is_packaged() {
        return Err("packaged".into());
    }
    c.cats.retain(|x| ALLOWED.contains(&x.as_str()));
    c.cats.dedup();
    if !["day", "week", "month"].contains(&c.every.as_str()) {
        c.every = "week".into();
    }
    c.hour = c.hour.min(23);
    if c.enabled && c.cats.is_empty() {
        return Err("Pick at least one thing to clean".into());
    }
    if c.enabled { create_task(&c)?; } else { delete_task(); }
    write("schedule.json", &c)?;
    Ok(state())
}

/// The clean itself, for the scheduled run (`how` = "schedule") and the Run now button.
pub fn run(how: &str) -> LastRun {
    let c: Config = read("schedule.json").unwrap_or_default();
    run_cats(c.cats, how)
}

/// Cleans the given categories, keeping only the ones a schedule is allowed to clean.
pub fn run_cats(cats: Vec<String>, how: &str) -> LastRun {
    let cats: Vec<String> = cats.into_iter().filter(|x| ALLOWED.contains(&x.as_str())).collect();
    let (_, found) = crate::scan::scan_some(|id| cats.iter().any(|c| c == id), |_| {});
    let picks: Vec<crate::clean::Pick> = cats
        .iter()
        .filter_map(|id| {
            let f = found.get(id.as_str())?;
            Some(crate::clean::Pick { category: id.clone(), paths: f.files.iter().map(|(p, _)| p.to_string_lossy().to_string()).collect() })
        })
        .collect();
    let r = crate::clean::run(&found, &picks, false, |_, _| {});
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let last = LastRun { at: now, freed: r.freed, recycled: r.recycled, skipped: r.skipped, how: how.into() };
    let _ = write("last-run.json", &last);
    last
}

#[cfg(windows)]
fn schtasks(args: &[&str]) -> std::io::Result<std::process::Output> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let sys = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| r"C:\Windows".into());
    std::process::Command::new(sys.join(r"System32\schtasks.exe")).args(args).creation_flags(CREATE_NO_WINDOW).output()
}

#[cfg(windows)]
fn task_present() -> bool {
    schtasks(&["/Query", "/TN", TASK]).map(|o| o.status.success()).unwrap_or(false)
}
#[cfg(not(windows))]
fn task_present() -> bool {
    false
}

#[cfg(windows)]
fn delete_task() {
    let _ = schtasks(&["/Delete", "/TN", TASK, "/F"]);
}
#[cfg(not(windows))]
fn delete_task() {}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

#[cfg(windows)]
fn create_task(c: &Config) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let user = format!("{}\\{}", std::env::var("USERDOMAIN").unwrap_or_default(), std::env::var("USERNAME").unwrap_or_default());
    let start = format!("2026-01-01T{:02}:00:00", c.hour);
    let trig = match c.every.as_str() {
        "day" => "<ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>".to_string(),
        "month" => "<ScheduleByMonth><DaysOfMonth><Day>1</Day></DaysOfMonth><Months><January/><February/><March/><April/><May/><June/><July/><August/><September/><October/><November/><December/></Months></ScheduleByMonth>".to_string(),
        _ => "<ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek><Sunday/></DaysOfWeek></ScheduleByWeek>".to_string(),
    };
    // Runs only while you're signed in, as you, without admin rights. If the PC was off at
    // the time, it runs the next time it can. It never wakes the PC.
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Author>Spare Room</Author><Description>Cleans the safe items you chose in Spare Room: temp files, browser cache, crash reports or empty folders. Turn it off in Spare Room, Auto clean.</Description></RegistrationInfo>
  <Triggers><CalendarTrigger><StartBoundary>{start}</StartBoundary><Enabled>true</Enabled>{trig}</CalendarTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>{user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT1H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>{cmd}</Command><Arguments>--auto-clean</Arguments></Exec></Actions>
</Task>"#,
        start = start,
        trig = trig,
        user = xml_escape(&user),
        cmd = xml_escape(&exe.to_string_lossy()),
    );
    let d = dir().ok_or("No app data folder")?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let path = d.join("task.xml");
    // Task Scheduler reads UTF-16 with a byte-order mark.
    let mut bytes = vec![0xFF, 0xFE];
    for u in xml.encode_utf16() {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    let out = schtasks(&["/Create", "/TN", TASK, "/XML", &path.to_string_lossy(), "/F"]).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("Windows didn't accept the schedule: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}
#[cfg(not(windows))]
fn create_task(_c: &Config) -> Result<(), String> {
    Err("Windows only".into())
}
