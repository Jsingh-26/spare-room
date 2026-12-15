# Spare Room

A small Windows app that finds space you can get back on your C: drive and cleans only what you tick.

- **Works offline.** No internet, no account, no Claude, no telemetry. See "How it stays offline" below.
- **A guided flow in three steps.** Scan, then one button cleans what is safe (temp files, caches, crash reports, extra copies of files, empty folders), then you decide on the rest one card at a time.
- **Safe items are pre-ticked; your own files never are.** Old downloads, large files, old installers and the Recycle Bin each wait for your tick.
- **Your own files go to the Recycle Bin**, so you can restore them. Only temp files and caches, which rebuild themselves, are deleted for good.
- **Lists like File Explorer.** Every file list shows name, folder, size, date modified and date created, and sorts by any of them (biggest first).
- **Start where you want.** The start screen has one big Start cleaning button (nothing is scanned until you press it) and small buttons for Apps, Startup, Virus check and Auto clean.
- **Four tools:** Apps (remove apps you don't use, each through its own uninstaller, one at a time), Startup (switch apps off at sign-in, the way Task Manager does, and back on any time), Virus check (runs a Microsoft Defender quick scan) and Auto clean (cleans the safe items you pick on a schedule).

## Install

1. Download the installer, **[Spare-Room-Setup-1.4.0.exe](https://jaspreet-builds.vercel.app/downloads/Spare-Room-Setup-1.4.0.exe)** (installs for you only, no admin needed). Every change is also built and tested on a Windows machine by this repo's Actions, which keep the built app as a download for a while.
2. Windows SmartScreen may say "Windows protected your PC", because the app isn't code-signed. Click **More info**, then **Run anyway**.
3. Open Spare Room from the Start menu or the desktop and press **Start cleaning**. The first time, it offers a desktop shortcut and starting with Windows.

Needs Windows 10 or 11 with the Microsoft Edge WebView2 Runtime, which Windows 11 and up-to-date Windows 10 already include.

## What it cleans

| Circle | What it is | How it's cleaned | Admin? |
|---|---|---|---|
| Temp files | Your `%TEMP%` files older than a day | Deleted for good | No |
| Browser cache | Chrome, Edge, Brave, Vivaldi and Firefox caches (not logins, history or bookmarks) | Deleted for good | No |
| Crash reports | Your crash dumps and Windows error reports | Deleted for good | No |
| Duplicates | Exact copies (by content hash) in Downloads, Documents, Desktop, Pictures, Videos, Music. One copy always stays: the one outside Downloads and Desktop first, then the oldest | Recycle Bin, pre-ticked | No |
| Empty folders | Empty folders in Downloads, Documents, Desktop | Removed directly (only if still empty; nothing in them to restore), pre-ticked | No |
| Recycle Bin | Empties it, on every drive, then checks it really is empty. Asked last among your picks, so its card shows the true total, including what you just cleaned. Keep it for now and the Done screen offers to empty it later | Deleted for good, your choice | No |
| Old downloads | Files in Downloads unchanged for 90 days | Recycle Bin, you tick each file | No |
| Large files | Files over 1 GB in your user folder (outside AppData) | Recycle Bin, you tick each file | No |
| Installers | .exe/.msi setup files in Downloads older than 14 days | Recycle Bin, you tick each file | No |
| Windows temp | `C:\Windows\Temp` files older than a day | Deleted for good | **Yes** |
| Update downloads | `C:\Windows\SoftwareDistribution\Download` | Deleted for good | **Yes** |

The two admin circles carry a small shield. Press **Run as admin** (top right) to restart the app with the Windows admin prompt.

Files that are in use (for example, a cache while the browser is open) are skipped and counted on the result screen.

**On purpose, it does not:** clean the registry (risky, no real gain), uninstall programs, delete `Windows.old`, restore points or the hibernation file, touch browser logins/history/cookies, or follow junctions and OneDrive cloud-only files (reading those would download them).

## Apps, Startup and Virus check

- **Apps** lists desktop apps (from Windows' Uninstall registry keys) and Store apps (from Windows' package manager), with size and install date. Common preinstalled extras are labelled "Often unneeded"; nothing is ever ticked for you. You tick apps, press Uninstall, and confirm each one in Spare Room; then the app's own uninstaller runs (Store apps are removed the way Settings removes them). Windows doesn't record when an app was last used, so that isn't shown.
- **Startup** lists what Windows starts at sign-in (Run keys and Startup folders). The switch writes the same "approved" flag Task Manager writes, so switching back on restores it exactly. Entries for all users need admin rights.
- **Virus check** starts Microsoft Defender's own quick scan (`MpCmdRun.exe -Scan -ScanType 1`) and shows its result. Spare Room has no virus scanner of its own. Defender itself may use Microsoft's cloud protection if that's switched on in Windows Security; that is Windows, not Spare Room.

## Auto clean

Pick any of temp files, browser cache, crash reports and empty folders, and how often (every day, every Sunday, or the 1st of every month, at the hour you choose). Spare Room adds a task to Windows Task Scheduler for your account only, with no admin rights. The task starts Spare Room with `--auto-clean`: it cleans just those items with no window and quits. It runs only while you're signed in, catches up the next time it can if the PC was off, and never wakes the PC. Downloads, large files, installers, duplicates and the Recycle Bin are never cleaned automatically. Switch it off in Auto clean, which removes the task. Settings and the last result live in `%LOCALAPPDATA%\SpareRoom`.

## Settings

The gear at the top (and the first time you open the app):

- **Start Spare Room with Windows.** Adds Spare Room to your own sign-in list (`HKCU\...\Run`, no admin rights). It opens in the taskbar, out of the way. Switch it off here or in the Startup tool.
- **Desktop shortcut.** Adds or removes "Spare Room" on your desktop. The installer also offers one on its last page.
- **Pin to the taskbar.** Windows lets only you do this: while Spare Room is open, right-click its icon in the taskbar and choose Pin to taskbar.

## Tests

`tests/core` runs the real scan and clean code against a fake home folder (Linux stands in a folder for the Recycle Bin): every category is scanned, cleaned the way the screens do it, and scanned again, which must find nothing. It also checks that a file in use is counted against its own category, that a path the scan didn't find is refused, and that admin-only folders are left alone without admin. Run `cargo test` in `tests/core`.

## How it stays offline

- The Rust side uses only `tauri`, `serde`, `walkdir`, `blake3`, `dirs` and `windows-sys`. No HTTP, TLS or socket library is in the build, and there is no auto-updater.
- The screen (`ui/`) has every font, icon and the 3D library (three.js) bundled locally. It has no web addresses and no `fetch`, `XMLHttpRequest` or `WebSocket` calls.
- The window's Content Security Policy blocks every outside connection: `connect-src` allows only the app's own local IPC channel.
- WebView2 background features (SmartScreen lookups, spell-check downloads, component updates, sync, pings) are switched off with browser arguments.
- `scripts/verify-offline.sh` checks all of this and runs on every build; the build fails if any check fails.
- The built `spare-room.exe` imports no networking DLL (no `ws2_32`, `wininet`, `winhttp`, `urlmon`); `build-from-linux.sh` checks that too.

WebView2 itself is part of Windows and is updated by Windows Update, separately from this app.

## Microsoft Store build

The Store package (`packaging/`, built by `scripts/pack-msix.ps1` on Windows) is the same app. Packaged apps can't ask for admin rights or change other apps, so the Store build leaves out the two admin circles (Windows temp and Update files), and its Apps and Startup lists open the matching Windows Settings page to make changes. Everything else is identical.

## Privacy

Spare Room collects no data. It has no network code, sends nothing anywhere, has no account, analytics, ads or telemetry, and keeps no log of your files. The scan results live only in the app's memory while it is open and are gone when you close it. Files you choose to clean go to the Recycle Bin or, for temp files and caches, are deleted on your PC. Nothing leaves your PC.

## Build it yourself

- **GitHub Actions** builds on every push to `main` (`.github/workflows/build.yml`) once Actions can run on this account.
- **From Linux:** `scripts/build-from-linux.sh` cross-builds the installer and portable zip, runs the offline checks, and confirms the .exe imports no networking DLL.
- **On Windows:** install Rust, then `cd src-tauri && npx @tauri-apps/cli@2 build`.

Open `ui/index.html` in a browser to preview the screen with sample data.

## Credits

three.js (MIT), Lucide icons (ISC), Onest font (OFL 1.1), Tauri (MIT/Apache-2.0). Licence files are in `ui/vendor` and `ui/fonts`.
