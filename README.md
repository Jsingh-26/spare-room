# Spare Room

A small Windows app that finds space you can get back on your C: drive and cleans only what you tick.

- **Works offline.** No internet, no account, no Claude, no telemetry. See "How it stays offline" below.
- **Nothing is removed until you tick it and confirm.** Nothing is ticked when a scan finishes.
- **Your own files go to the Recycle Bin**, so you can restore them. Only temp files and caches, which rebuild themselves, are deleted for good.

## Install

1. Open the newest release on this repo's **Releases** page and download **Spare-Room-Setup.exe** (installs for you only, no admin needed) or **Spare-Room-portable.zip** (unzip and run `Spare Room.exe`, keeping `WebView2Loader.dll` beside it).
2. Windows SmartScreen may say "Windows protected your PC", because the app isn't code-signed. Click **More info**, then **Run anyway**.
3. Open Spare Room from the Start menu and press **Scan**.

Needs Windows 10 or 11 with the Microsoft Edge WebView2 Runtime, which Windows 11 and up-to-date Windows 10 already include.

## What it cleans

| Circle | What it is | How it's cleaned | Admin? |
|---|---|---|---|
| Temp files | Your `%TEMP%` files older than a day | Deleted for good | No |
| Browser cache | Chrome, Edge, Brave, Vivaldi and Firefox caches (not logins, history or bookmarks) | Deleted for good | No |
| Crash reports | Your crash dumps and Windows error reports | Deleted for good | No |
| Old downloads | Files in Downloads unchanged for 90 days | Recycle Bin, you tick each file | No |
| Installers | .exe/.msi setup files in Downloads older than 14 days | Recycle Bin, you tick each file | No |
| Duplicates | Exact copies (by content hash) in Downloads, Documents, Desktop, Pictures, Videos, Music; the oldest copy is kept | Recycle Bin, you tick each file | No |
| Large files | Files over 1 GB in your user folder (outside AppData) | Recycle Bin, you tick each file | No |
| Empty folders | Empty folders in Downloads, Documents, Desktop | Recycle Bin | No |
| Recycle Bin | Empties it (done before anything else, so files cleaned in the same run stay restorable) | Deleted for good | No |
| Windows temp | `C:\Windows\Temp` files older than a day | Deleted for good | **Yes** |
| Update downloads | `C:\Windows\SoftwareDistribution\Download` | Deleted for good | **Yes** |

The two admin circles carry a small shield. Press **Run as admin** (top right) to restart the app with the Windows admin prompt.

Files that are in use (for example, a cache while the browser is open) are skipped and counted on the result screen.

**On purpose, it does not:** clean the registry (risky, no real gain), uninstall programs, delete `Windows.old`, restore points or the hibernation file, touch browser logins/history/cookies, or follow junctions and OneDrive cloud-only files (reading those would download them).

## How it stays offline

- The Rust side uses only `tauri`, `serde`, `walkdir`, `blake3`, `dirs` and `windows-sys`. No HTTP, TLS or socket library is in the build, and there is no auto-updater.
- The screen (`ui/`) has every font, icon and the 3D library (three.js) bundled locally. It has no web addresses and no `fetch`, `XMLHttpRequest` or `WebSocket` calls.
- The window's Content Security Policy blocks every outside connection: `connect-src` allows only the app's own local IPC channel.
- WebView2 background features (SmartScreen lookups, spell-check downloads, component updates, sync, pings) are switched off with browser arguments.
- `scripts/verify-offline.sh` checks all of this and runs on every build; the build fails if any check fails.
- The built `spare-room.exe` imports no networking DLL (no `ws2_32`, `wininet`, `winhttp`, `urlmon`); `build-from-linux.sh` checks that too.

WebView2 itself is part of Windows and is updated by Windows Update, separately from this app.

## Build it yourself

- **GitHub Actions** builds on every push to `main` (`.github/workflows/build.yml`) once Actions can run on this account.
- **From Linux:** `scripts/build-from-linux.sh` cross-builds the installer and portable zip, runs the offline checks, and confirms the .exe imports no networking DLL.
- **On Windows:** install Rust, then `cd src-tauri && npx @tauri-apps/cli@2 build`.

Open `ui/index.html` in a browser to preview the screen with sample data.

## Credits

three.js (MIT), Lucide icons (ISC), Onest font (OFL 1.1), Tauri (MIT/Apache-2.0). Licence files are in `ui/vendor` and `ui/fonts`.
